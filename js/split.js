// Pure bill-splitting logic: takes the bill state, returns who owes what. No DOM in here so it can be tested in Node.
import { parseMoney, parseNumber, roundShares } from './money.js';

/** Value of a money box in cents; blank or invalid counts as 0. */
const cents = (text) => {
  const c = parseMoney(text);
  return c === null || Number.isNaN(c) ? 0 : c;
};

/** Quantity box: blank, zero or junk means 1 so an item never silently vanishes. */
export function itemQty(item) {
  const q = parseNumber(item.qty);
  return q === null || Number.isNaN(q) || q <= 0 ? 1 : q;
}

/** Line total and unit price for one item, whichever of the two the person typed. */
export function itemAmounts(item) {
  const qty = itemQty(item);
  const typed = cents(item.price);
  if (item.mode === 'total') return { line: typed, unit: Math.round(typed / qty), qty };
  return { line: Math.round(typed * qty), unit: typed, qty };
}

/** A percent-or-dollar adjustment (tax, tip) resolved to cents against a base. */
function adjustment(setting, baseCents) {
  if (!setting) return 0;
  if (setting.mode === 'amount') return cents(setting.value);
  const pct = parseNumber(setting.value);
  return pct === null || Number.isNaN(pct) ? 0 : Math.round((baseCents * pct) / 100);
}

/**
 * Work out everyone's share.
 *
 * Shares are tracked as exact fractions of a cent and each person's total is rounded only
 * once at the end. That keeps everyone within 1¢ of their true share no matter how many
 * items get split three ways, instead of the same person eating a penny on every item.
 * Bill-level amounts (subtotal, tax, tip...) stay in whole cents, as they'd be on a receipt.
 */
export function computeSplit(state) {
  const people = state.people;
  const ids = people.map((p) => p.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  const exactSub = ids.map(() => 0);
  const lines = ids.map(() => []);

  let subtotal = 0;
  let unassigned = 0;
  const items = state.items.map((item) => {
    const { line, unit, qty } = itemAmounts(item);
    const sharers = (item.people || []).filter((id) => index.has(id));
    if (sharers.length === 0) {
      unassigned += line;
    } else if (line !== 0) {
      subtotal += line;
      const share = line / sharers.length;
      for (const id of sharers) {
        const i = index.get(id);
        exactSub[i] += share;
        lines[i].push({ name: item.name || 'Item', exact: share, sharedWith: sharers.length });
      }
    }
    return { id: item.id, line, unit, qty, assigned: sharers.length > 0 };
  });

  const discount = Math.min(cents(state.discount), subtotal);
  const tax = adjustment(state.tax, subtotal - discount);
  const tipBase = state.tip?.base === 'posttax' ? subtotal - discount + tax : subtotal;
  const tip = adjustment(state.tip, tipBase);
  const fees = cents(state.fees);
  const total = subtotal - discount + tax + tip + fees;

  // Extras are shared in proportion to what each person ordered (evenly if nobody ordered anything).
  const portion = (amount, i) =>
    subtotal > 0 ? (amount * exactSub[i]) / subtotal : amount / Math.max(ids.length, 1);

  const exactTotals = ids.map(
    (_, i) => exactSub[i] - portion(discount, i) + portion(tax, i) + portion(tip, i) + portion(fees, i),
  );
  const { cents: totals, tie } = roundShares(exactTotals, total, index.get(state.pennyTo) ?? -1);

  const result = ids.map((id, i) => {
    const shown = {
      items: lines[i].map((l) => ({ name: l.name, cents: Math.round(l.exact), sharedWith: l.sharedWith })),
      discount: Math.round(portion(discount, i)),
      tax: Math.round(portion(tax, i)),
      tip: Math.round(portion(tip, i)),
      fees: Math.round(portion(fees, i)),
    };
    const listed =
      shown.items.reduce((a, l) => a + l.cents, 0) - shown.discount + shown.tax + shown.tip + shown.fees;
    // Whatever the per-line rounding missed, so each breakdown adds up to the person's total.
    return { id, name: people[i].name, ...shown, rounding: totals[i] - listed, total: totals[i] };
  });

  // Only report a tie that actually lands on someone (e.g. not when nobody owes anything).
  const penny = tie && tie.extra > 0
    ? {
        cents: tie.extra,
        candidates: tie.candidates.map((i) => ids[i]),
        receivers: tie.candidates.filter((i) => totals[i] > Math.floor(exactTotals[i] + 1e-6)).map((i) => ids[i]),
      }
    : null;

  return { items, subtotal, discount, tax, tip, fees, total, unassigned, people: result, penny };
}
