import { RANKS, parseTurn, numeric, primeStatus, rankValue, play } from './engine.mjs';
import { primeTokens, compositeEquations } from './trump-data.mjs';

const ranks = [...RANKS];
const counts = values => ranks.map(rank => values.filter(value => value === rank).length);
const rankIndex = rank => ranks.indexOf(rank);
const values = ranks.map(rank => String(rankValue(rank)));
const jokerIndex = rankIndex('X');
const table = [...new Set(primeTokens.map(token => numeric(token, []).toString()))]
  .sort((a, b) => b.length - a.length || b.localeCompare(a));
const factorPrimes = [];
for (let n = 2; n <= 36244; n++) {
  let prime = true;
  for (const p of factorPrimes) {
    if (p * p > n) break;
    if (n % p === 0) { prime = false; break; }
  }
  if (prime) factorPrimes.push(n);
}
const cmpConcat = (a, b) => (b + a).localeCompare(a + b);
const exhausted = Symbol('search limit');
const strong = (a, b, reversed) => b === null || (reversed ? a < b : a > b);
const suffixMemo = new Map();

// Relax the suffix by assigning every X the best possible digit(s).
// Selecting by width then value maximizes/minimizes the concatenation length
// first. Within equal widths, substituting a larger value is monotone.
function boundSuffix(pool, size, reversed) {
  const key = `${reversed}:${size}:${pool.join(',')}`;
  if (suffixMemo.has(key)) return suffixMemo.get(key);
  const available = ranks.flatMap((rank, i) => Array(pool[i]).fill(rank === 'X' ? (reversed ? '0' : '13') : values[i]));
  available.sort((a, b) => reversed ? Number(a) - Number(b) : Number(b) - Number(a));
  const bound = available.slice(0, size).sort(reversed ? (a, b) => -cmpConcat(a, b) : cmpConcat).join('');
  if (suffixMemo.size >= 12000) suffixMemo.clear();
  suffixMemo.set(key, bound);
  return bound;
}

function* encodings(digits, pool, spend, slots = null) {
  if (!digits) {
    if (slots === null || slots === 0) yield { text: '', assignments: [], rest: pool };
    return;
  }
  if (slots !== null && (slots < 1 || digits.length < slots || digits.length > 2 * slots)) return;
  spend();
  for (const [i, rank] of ranks.entries()) {
    if (!pool[i]) continue;
    const choices = rank === 'X' ? [digits[0], digits.slice(0, 2)].filter((v, j) => j === 0 || (v.length === 2 && /^1[0-3]$/.test(v))) : [values[i]];
    for (const value of choices) {
      if (!digits.startsWith(value)) continue;
      const rest = [...pool]; rest[i]--;
      for (const tail of encodings(digits.slice(value.length), rest, spend, slots === null ? null : slots - 1)) {
        yield { text: rank + tail.text, assignments: rank === 'X' ? [value, ...tail.assignments] : tail.assignments, rest: tail.rest };
      }
    }
  }
}

function factors(value) {
  const groups = [];
  for (const p of factorPrimes) {
    if (p * p > value) break;
    let power = 0;
    while (value % p === 0) { value /= p; power++; }
    if (power) groups.push([p, power]);
  }
  if (value > 1) groups.push([value, 1]);
  return groups;
}

function* powers(exponent) {
  yield [exponent];
  for (let base = 2; base ** 2 <= exponent; base++) {
    for (let power = 2; base ** power <= exponent; power++) {
      if (base ** power === exponent) {
        for (const tail of powers(power)) yield [base, ...tail];
      }
    }
  }
}

function* formulas(groups, spend, minPower = 1) {
  spend();
  if (!groups.length) { yield []; return; }
  const [[base, count], ...rest] = groups;
  for (let part = minPower; part <= count; part++) {
    const remaining = part === count ? rest : [[base, count - part], ...rest];
    for (const suffix of formulas(remaining, spend, part === count ? 1 : part)) {
      if (part === 1) yield [[base], ...suffix];
      else for (const tower of powers(part)) yield [[base, ...tower], ...suffix];
    }
  }
}

function* encodeFormula(parts, pool, spend, index = 0) {
  if (index === parts.length) { yield { text: '', assignments: [], rest: pool }; return; }
  const token = parts[index];
  if (typeof token === 'string') {
    for (const tail of encodeFormula(parts, pool, spend, index + 1)) yield { ...tail, text: token + tail.text };
    return;
  }
  for (const head of encodings(String(token), pool, spend)) {
    for (const tail of encodeFormula(parts, head.rest, spend, index + 1)) {
      yield { text: head.text + tail.text, assignments: [...head.assignments, ...tail.assignments], rest: tail.rest };
    }
  }
}

function assignmentText(assignments) {
  return assignments.map(value => `|X=${({ 1: 'A', 10: 'T', 11: 'J', 12: 'Q', 13: 'K' })[value] ?? value}`).join('');
}

function factorPlay(number, pool, spend, accept) {
  for (const groups of formulas(factors(Number(number)), spend)) {
    const parts = groups.flatMap((group, g) => [...(g ? ['*'] : []), ...group.flatMap((n, i) => i ? ['^', n] : [n])]);
    if (parts.length < 3) continue;
    for (const material of encodeFormula(parts, pool, spend)) if (accept(material.rest)) return material;
  }
  return null;
}

function search(pool, size, options) {
  const { reversed, kind, limit, accept = () => true, stopAtFirst = false } = options;
  let best = options.seed ?? null;
  let threshold = best?.value ?? options.threshold ?? null;
  let visited = 0;
  const spend = () => { if (++visited > limit) throw exhausted; };
  const seen = new Set();
  const canImprove = bound => strong(bound, threshold, reversed);
  function visit(remaining, left, digits, sequence, assignments) {
    spend();
    if (!left) {
      const value = BigInt(digits);
      if (!canImprove(value) || !accept(remaining)) return false;
      const special = value === 57n || value === 1729n;
      const status = kind === 'bound' ? null : primeStatus(value);
      let notation = sequence + assignmentText(assignments);
      if (kind === 'prime' && status === 'composite') return false;
      if (kind === 'reply' && status === 'composite' && !special) return false;
      if (kind === 'composite') {
        if (status !== 'composite') return false;
        const material = factorPlay(value, remaining, spend, accept);
        if (!material) return false;
        notation = `${sequence}=${material.text}${assignmentText([...assignments, ...material.assignments])}`;
      }
      best = { value, notation };
      threshold = value;
      return stopAtFirst;
    }
    // Equivalent physical counts + decimal prefix have identical completions.
    const key = digits + ':' + remaining.join(',');
    if (seen.has(key)) return false;
    seen.add(key);
    const children = [];
    for (const [i, rank] of ranks.entries()) {
      if (!remaining[i]) continue;
      const rest = [...remaining]; rest[i]--;
      if (!accept(rest)) continue;
      const suffix = boundSuffix(rest, left - 1, reversed);
      const choices = rank === 'X' ? Array.from({ length: 14 }, (_, j) => String(j)) : [values[i]];
      for (const token of choices) {
        if ((!digits && token === '0') || (left === 1 && (kind === 'prime' || kind === 'reply') &&
          !/[1379]$/.test(token))) continue;
        const prefix = digits + token;
        const bound = BigInt(prefix + suffix);
        if (canImprove(bound)) children.push({ rank, token, prefix, bound, rest });
      }
    }
    children.sort((a, b) => a.bound === b.bound ? 0 : strong(a.bound, b.bound, reversed) ? -1 : 1);
    for (const next of children) {
      if (!canImprove(next.bound)) break;
      if (visit(next.rest, left - 1, next.prefix, sequence + next.rank,
        next.rank === 'X' ? [...assignments, next.token] : assignments)) return true;
    }
    return false;
  }
  if (pool.reduce((a, b) => a + b, 0) < size) return { best: null, complete: true };
  try {
    const bound = BigInt(boundSuffix(pool, size, reversed));
    if (canImprove(bound)) visit(pool, size, '', '', []);
    return { best, complete: true };
  } catch (error) {
    if (error !== exhausted) throw error;
    return { best, complete: false };
  }
}

function seedPrime(pool, size, reversed) {
  const ordered = reversed ? [...table].reverse() : table;
  for (const digits of ordered) {
    if (digits.length < size || digits.length > size * 2) continue;
    const match = encodings(digits, pool, () => {}, size).next().value;
    if (match && primeStatus(BigInt(digits)) !== 'composite') return { value: BigInt(digits), notation: match.text + assignmentText(match.assignments) };
  }
  return null;
}

const knownComposites = compositeEquations.map(text => parseTurn('p', text));
function seedComposite(state, player, size, reversed, threshold) {
  let best = null;
  const trial = { ...state, turn: player, drawn: '', field: null, winner: null };
  for (const turn of knownComposites) {
    if (turn.display.length !== size) continue;
    const value = numeric(turn.display, turn.jokerValues);
    if (!strong(value, best?.value ?? threshold, reversed)) continue;
    try {
      const result = play(trial, turn.raw);
      if (result.turn.penalty === null) best = { value, notation: turn.raw };
    } catch { /* The notation may require cards this player does not hold. */ }
  }
  return best;
}

function responseLabel(state, player, size, candidate) {
  const opponent = state.players.find(p => p !== player);
  const held = counts(state.hands[player].map(c => c.rank));
  const reserve = counts(state.reserve.map(c => c.rank));
  const turn = parseTurn(player, candidate.notation);
  const release = counts([...turn.material]);
  const total = ranks.map((rank, i) => (rank === 'X' ? 2 : 4) - held[i] - reserve[i] + release[i]);
  const base = { reversed: state.revolution, threshold: candidate.value, stopAtFirst: true, limit: 2200 };
  function noReply(pool, physicalLimit, accept) {
    if (physicalLimit < size) return true;
    const prime = search(pool, size, { ...base, kind: 'reply', accept });
    if (prime.best || !prime.complete) return false;
    if (!state.rule.composite || physicalLimit < size + 2) return true;
    // Beyond five displayed cards only a numeric bound is used for proof.
    // A larger numerical display might be a legal composite.
    const kind = size <= 5 ? 'composite' : 'bound';
    const reply = search(pool, size, { ...base, kind, accept });
    return reply.complete && !reply.best;
  }
  if (noReply(total, total.reduce((a, b) => a + b, 0))) return '絶';
  const batches = (state.publicStock ?? []).filter(batch => batch.count > 0);
  const tracked = batches.every(batch => !batch.ranks || batch.ranks.length === batch.count)
    && batches.reduce((sum, batch) => sum + batch.count, 0) === state.deck.length;
  const known = counts(tracked ? batches.flatMap(batch => batch.ranks ?? []) : []);
  const unknown = total.map((value, i) => value - known[i] - release[i]);
  if (unknown.some(value => value < 0)) return '';
  const sizeLimit = state.hands[opponent].length;
  const withinHand = remaining => unknown.reduce((sum, count, i) => sum + count - remaining[i], 0) <= sizeLimit;
  if (noReply(unknown, sizeLimit, withinHand)) return '確';
  return '';
}

export function compareFirepower(state) {
  const players = [state.firstPlayer ?? state.players[0], ...state.players.filter(p => p !== (state.firstPlayer ?? state.players[0]))];
  return players.map(player => {
    const pool = counts(state.hands[player].map(card => card.rank));
    return Array.from({ length: 9 }, (_, i) => {
      const size = i + 2;
      if (state.hands[player].length < size) return { size, complete: true };
      const reversed = state.revolution;
      const seed = seedPrime(pool, size, reversed);
      const difficultRange = size >= 5 && boundSuffix(pool, size, false).length < 2 * size - 1;
      const prime = search(pool, size, { reversed, seed, kind: 'prime', limit: difficultRange ? 1800 : 7000 });
      let candidate = prime.best, complete = prime.complete;
      if (state.rule.composite && size <= 5 && state.hands[player].length >= size + 2) {
        const threshold = candidate?.value ?? null;
        const seed = seedComposite(state, player, size, reversed, threshold);
        const composite = search(pool, size, { reversed, seed, threshold, kind: 'composite', limit: 4600 });
        candidate = composite.best ?? candidate;
        complete &&= composite.complete;
      }
      if (!candidate) return { size, complete };
      const difficult = size >= 5 && candidate.value.toString().length < size * 2 - 1;
      return { size, complete, notation: candidate.notation, number: candidate.value.toString(), difficult,
        label: responseLabel(state, player, size, candidate),
        probable: !candidate.notation.includes('=') && primeStatus(candidate.value) === 'probable' };
    });
  });
}
