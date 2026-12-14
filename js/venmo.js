// Venmo payment links. Venmo's API is closed to new apps, but its documented payment links
// (https://venmo.com/paymentlinks) open Venmo with the amount, recipient and note filled in.
// The person still confirms in Venmo, so nothing here can move money by itself.

/** "@Ann-Lee " → "Ann-Lee". Returns '' if it doesn't look like a Venmo username. */
export function cleanUsername(text) {
  const name = String(text ?? '').trim().replace(/^@+/, '');
  return /^[A-Za-z0-9_-]{2,40}$/.test(name) ? name : '';
}

/**
 * Build a Venmo link.
 * @param {'pay'|'charge'} txn  pay = send money to `to`; charge = request money from `to`
 * @param {string} to  Venmo username
 * @param {number} cents  amount, must be positive
 * @param {string} note  shown on the payment; Venmo requires one
 * Returns null when there isn't enough to build a link.
 */
export function venmoLink(txn, to, cents, note) {
  const user = cleanUsername(to);
  if (!user || !(cents > 0)) return null;
  const params = new URLSearchParams({
    txn,
    recipients: user,
    amount: (cents / 100).toFixed(2),
    note: String(note || '').trim() || 'Bill split',
    // Venmo notes are public by default; a bill split is nobody else's business.
    audience: 'private',
  });
  return `https://venmo.com/?${params}`;
}
