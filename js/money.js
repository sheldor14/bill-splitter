// Money helpers. All math happens in integer cents so 0.1 + 0.2 problems never show up on a bill.

/**
 * Parse what someone typed into a price box into cents.
 * Accepts "12", "12.5", ".99", "$1,234.50" and simple arithmetic like "3*4.50" or "12.99+2".
 * Returns null for an empty box and NaN for something that isn't a number.
 */
export function parseMoney(text) {
  const value = parseNumber(text);
  if (value === null || Number.isNaN(value)) return value;
  return Math.round(value * 100);
}

/** Same rules as parseMoney but returns the plain number (used for quantities and percents). */
export function parseNumber(text) {
  const cleaned = String(text ?? '').replace(/[$,%\s]/g, '').toLowerCase();
  if (cleaned === '') return null;
  const value = evaluate(cleaned);
  return Number.isFinite(value) ? value : NaN;
}

/** Format cents as "$12.50" (or "-$3.00"). */
export function formatCents(cents) {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  return `${sign}$${dollars}.${String(abs % 100).padStart(2, '0')}`;
}

/** Format cents as a plain "12.50" for putting back into an input. */
export function centsToInput(cents) {
  return (cents / 100).toFixed(2);
}

// Fractions of a cent closer than this count as equal (guards against float noise like 0.3333 vs 0.33330001).
const EPS = 1e-6;

/**
 * Round exact (fractional-cent) shares to whole cents that add up to exactly `target`.
 *
 * Largest-remainder rounding: everyone gets their rounded-down share, then the leftover
 * pennies go to whoever was closest to the next cent, so nobody ends up more than 1¢ off.
 * When people are tied (e.g. $10 ÷ 3 = 333.33¢ each) there is no fair answer, so the tie
 * goes to the `priority` index if given, otherwise to the earliest person, and the tie is
 * reported back so the caller can let someone choose.
 *
 * Returns { cents, tie } where tie is null or { candidates: [indices], extra: pennies handed out among them }.
 */
export function roundShares(exact, target, priority = -1) {
  const n = exact.length;
  if (n === 0) return { cents: [], tie: null };
  const cents = exact.map((x) => Math.floor(x + EPS));
  const rem = exact.map((x, i) => Math.max(0, x - cents[i]));
  let left = target - cents.reduce((a, b) => a + b, 0);

  const rank = (i) => (i === priority ? -1 : i);
  const order = [...rem.keys()].sort((a, b) =>
    Math.abs(rem[a] - rem[b]) < EPS ? rank(a) - rank(b) : rem[b] - rem[a],
  );

  let tie = null;
  if (left > 0 && left < n) {
    const cutoff = rem[order[left - 1]];
    if (Math.abs(cutoff - rem[order[left]]) < EPS) {
      const candidates = order.filter((i) => Math.abs(rem[i] - cutoff) < EPS).sort((a, b) => a - b);
      const sureThing = order.filter((i) => rem[i] > cutoff + EPS).length;
      tie = { candidates, extra: left - sureThing };
    }
  }

  // Normally 0 <= left < n; the loop also copes with odd inputs (left >= n or negative).
  for (let k = 0; left > 0; k++, left--) cents[order[k % n]] += 1;
  for (let k = n - 1; left < 0; k--, left++) cents[order[((k % n) + n) % n]] -= 1;

  return { cents, tie };
}

// --- tiny arithmetic evaluator (no eval) for "+ - * /" and parentheses ---

function evaluate(src) {
  let pos = 0;
  const peek = () => src[pos];

  function number() {
    const m = /^(\d+\.?\d*|\.\d+)/.exec(src.slice(pos));
    if (!m) throw new Error('number expected');
    pos += m[0].length;
    return parseFloat(m[0]);
  }
  function factor() {
    if (peek() === '-') { pos++; return -factor(); }
    if (peek() === '+') { pos++; return factor(); }
    if (peek() === '(') {
      pos++;
      const v = expr();
      if (peek() !== ')') throw new Error(') expected');
      pos++;
      return v;
    }
    return number();
  }
  function term() {
    let v = factor();
    while (peek() === '*' || peek() === 'x' || peek() === '/') {
      const op = src[pos++];
      const rhs = factor();
      v = op === '/' ? v / rhs : v * rhs;
    }
    return v;
  }
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') {
      const op = src[pos++];
      const rhs = term();
      v = op === '+' ? v + rhs : v - rhs;
    }
    return v;
  }

  try {
    const v = expr();
    return pos === src.length ? v : NaN;
  } catch {
    return NaN;
  }
}
