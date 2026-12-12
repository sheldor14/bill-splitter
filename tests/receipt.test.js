import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emailToText, htmlToText, looksLikeEmail, parseReceipt, receiptCheck } from '../js/receipt.js';

test('restaurant receipt with tax, tip guide and payment lines', () => {
  const r = parseReceipt(`
    THE CORNER BISTRO
    123 Main St  (555) 123-4567
    Server: Dana   Table 12   Guests: 3
    Check #4821    12/11/2026 7:42 PM
    2 Margherita Pizza        28.00
    Caesar Salad              11.50
      + chicken                4.00
    3 @ 6.50 IPA Draft        19.50
    Iced Tea                   3.25
    Subtotal                  66.25
    Sales Tax 8.875%           5.88
    Total                     72.13
    VISA ****1234             72.13
    Suggested gratuity:
    18% = $11.93
    20% = $13.25
  `);
  assert.deepEqual(r.items, [
    { name: 'Margherita Pizza', qty: 2, cents: 2800 },
    { name: 'Caesar Salad (chicken)', qty: 1, cents: 1550 },
    { name: 'IPA Draft', qty: 3, cents: 1950 },
    { name: 'Iced Tea', qty: 1, cents: 325 },
  ]);
  assert.equal(r.subtotal, 6625);
  assert.equal(r.tax, 588);
  assert.equal(r.tip, null);
  assert.equal(r.total, 7213);
  const check = receiptCheck(r);
  assert.equal(check.subtotalMatches, true);
  assert.equal(check.totalMatches, true);
});

test('delivery email with prices on their own line, fees, promo and tip', () => {
  const r = parseReceipt(`
    Your order from Joe's Pizza
    1x Large Pepperoni
    $21.99
    2x Garlic Knots
    $11.98
    Subtotal
    $33.97
    Delivery Fee
    $2.99
    Service Fee
    $4.08
    Estimated Tax
    $3.01
    Promotion
    -$5.00
    Dasher Tip
    $6.00
    Total
    $45.05
  `);
  assert.deepEqual(r.items, [
    { name: 'Large Pepperoni', qty: 1, cents: 2199 },
    { name: 'Garlic Knots', qty: 2, cents: 1198 },
  ]);
  assert.equal(r.fees, 299 + 408);
  assert.equal(r.tax, 301);
  assert.equal(r.discount, 500);
  assert.equal(r.tip, 600);
  assert.equal(r.total, 4505);
  assert.equal(receiptCheck(r).totalMatches, true);
});

test('messy photo text: comma decimals, tax flags, "Total Tax", discounts in parens', () => {
  const r = parseReceipt(`
    BURGER 9,99 T
    FRIES  3,49 T
    SODA 2.29 F
    COUPON (1.00)
    Total Tax 0.91
    TOTAL 15.68
    CASH 20.00
    CHANGE 4.32
  `);
  assert.deepEqual(r.items.map((i) => [i.name, i.cents]), [['BURGER', 999], ['FRIES', 349], ['SODA', 229]]);
  assert.equal(r.discount, 100);
  assert.equal(r.tax, 91);
  assert.equal(r.total, 1568);
  assert.equal(receiptCheck(r).totalMatches, true);
});

test('blank and junk input', () => {
  assert.deepEqual(parseReceipt('').items, []);
  assert.deepEqual(parseReceipt('hello\nno prices here\n12/11/2026 7:30').items, []);
  assert.equal(receiptCheck(parseReceipt('')).totalMatches, null);
});

test('htmlToText keeps table rows as lines', () => {
  const text = htmlToText(`<html><head><style>td{color:red}</style></head><body>
    <table><tr><td>2x Tacos</td><td>&#36;8.00</td></tr>
    <tr><td>Horchata&nbsp;&amp;&nbsp;Ice</td><td>$3.50</td></tr></table>
    <p>Total</p><p>$11.50</p></body></html>`);
  assert.equal(text, '2x Tacos $8.00\nHorchata & Ice $3.50\nTotal\n$11.50');
});

test('emailToText reads a multipart email with quoted-printable HTML', () => {
  const eml = [
    'From: "Joe\'s Pizza" <orders@example.com>',
    'To: someone@example.com',
    'Subject: =?UTF-8?Q?Your_order_from_Joe=E2=80=99s?= =?UTF-8?Q?_Pizza?=',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'View this email in your browser.',
    '--b1',
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    '<table><tr><td>1x Large Pepperoni</td><td>$21.9=',
    '9</td></tr><tr><td>Total</td><td style=3D"bold">$21.99</td></tr></table>',
    '--b1--',
    '',
  ].join('\r\n');
  assert.ok(looksLikeEmail(eml));
  const { subject, text } = emailToText(eml);
  assert.equal(subject, 'Your order from Joe’s Pizza');
  const r = parseReceipt(text);
  assert.deepEqual(r.items, [{ name: 'Large Pepperoni', qty: 1, cents: 2199 }]);
  assert.equal(r.total, 2199);
});

test('emailToText decodes a base64 plain-text body', () => {
  const body = Buffer.from('Burrito 12.00\nChips 3.00\nTotal 15.00').toString('base64');
  const eml = `Subject: Receipt\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${body}\r\n`;
  const r = parseReceipt(emailToText(eml).text);
  assert.equal(r.items.length, 2);
  assert.equal(r.total, 1500);
  assert.equal(looksLikeEmail('Burger 9.99\nTotal 9.99'), false);
});

// Real screenshot of an online order (Toast-style): names wrap onto several lines with the price
// beside the middle line, and items with options print "$0.00" on the parent line and the price on
// the option line. This is the actual OCR output for that screenshot after upscaling.
const WRAPPED_ORDER_OCR = `1 Big Hawaiian Pizza $0.00
Big Hawaiian Pizza

22.80
(SIXER) $
1 Mexican Coke $5.00
1 Dogfish Head 60 Minute
IPA $8.00
1 Della Bella $25.80
1 Chicken Parm
Sandwich (Single or $0.00
Double)
Double Stack (Chicken $17.90
Parm)
Subtotal $79.50
State & Local Tax $7.05
Tip $15.90
Total $102.45
`;

test('online order screenshot: wrapped names and $0.00 parent lines with priced options', () => {
  const r = parseReceipt(WRAPPED_ORDER_OCR);
  assert.deepEqual(r.items, [
    { name: 'Big Hawaiian Pizza (SIXER)', qty: 1, cents: 2280 },
    { name: 'Mexican Coke', qty: 1, cents: 500 },
    { name: 'Dogfish Head 60 Minute IPA', qty: 1, cents: 800 },
    { name: 'Della Bella', qty: 1, cents: 2580 },
    { name: 'Chicken Parm Sandwich (Single or Double): Double Stack (Chicken Parm)', qty: 1, cents: 1790 },
  ]);
  assert.equal(r.subtotal, 7950);
  assert.equal(r.tax, 705);
  assert.equal(r.tip, 1590);
  assert.equal(r.total, 10245);
  const check = receiptCheck(r);
  assert.equal(check.subtotalMatches, true);
  assert.equal(check.totalMatches, true);
});

test('the same order typed cleanly (price on the first line of each item)', () => {
  const r = parseReceipt(`1 Big Hawaiian Pizza $0.00
Big Hawaiian Pizza (SIXER) $22.80
2 Mexican Coke $10.00
1 Chicken Parm Sandwich (Single or Double) $0.00
Double Stack (Chicken Parm) $17.90
Subtotal $50.70`);
  assert.deepEqual(r.items, [
    { name: 'Big Hawaiian Pizza (SIXER)', qty: 1, cents: 2280 },
    { name: 'Mexican Coke', qty: 2, cents: 1000 },
    { name: 'Chicken Parm Sandwich (Single or Double): Double Stack (Chicken Parm)', qty: 1, cents: 1790 },
  ]);
  assert.equal(receiptCheck(r).subtotalMatches, true);
});

test('a dollar amount with a lost decimal point is read as cents', () => {
  const r = parseReceipt('Burger $12.00\nSubtotal $1200\nTotal $1200');
  assert.equal(r.subtotal, 1200);
  assert.equal(r.total, 1200);
});

test('header lines are not glued onto the first item', () => {
  const r = parseReceipt('JOE\'S DINER\n2 Guests\nServer: Pat\nBurger 9.99\nFries 3.50\nTotal 13.49');
  assert.deepEqual(r.items, [{ name: 'Burger', qty: 1, cents: 999 }, { name: 'Fries', qty: 1, cents: 350 }]);
});
