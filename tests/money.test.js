import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatCents, parseMoney, parseNumber, roundShares } from '../js/money.js';

test('parseMoney reads plain and messy prices', () => {
  assert.equal(parseMoney('12'), 1200);
  assert.equal(parseMoney('12.5'), 1250);
  assert.equal(parseMoney('.99'), 99);
  assert.equal(parseMoney('12.'), 1200);
  assert.equal(parseMoney('$1,234.50'), 123450);
  assert.equal(parseMoney(' 7.25 '), 725);
});

test('parseMoney does not care about leading zeros', () => {
  assert.equal(parseMoney('012.50'), 1250);
  assert.equal(parseMoney('0.5'), 50);
});

test('parseMoney does arithmetic', () => {
  assert.equal(parseMoney('3*4.50'), 1350);
  assert.equal(parseMoney('3x4.50'), 1350);
  assert.equal(parseMoney('12.99+2.01'), 1500);
  assert.equal(parseMoney('(10+5)/2'), 750);
  assert.equal(parseMoney('20-2.5'), 1750);
});

test('parseMoney: blank is null, junk is NaN', () => {
  assert.equal(parseMoney(''), null);
  assert.equal(parseMoney('   '), null);
  assert.ok(Number.isNaN(parseMoney('abc')));
  assert.ok(Number.isNaN(parseMoney('1..2')));
  assert.ok(Number.isNaN(parseMoney('5/0')));
  assert.ok(Number.isNaN(parseMoney('3*')));
});

test('parseNumber strips a percent sign', () => {
  assert.equal(parseNumber('8.875%'), 8.875);
});

test('formatCents', () => {
  assert.equal(formatCents(0), '$0.00');
  assert.equal(formatCents(5), '$0.05');
  assert.equal(formatCents(123456), '$1,234.56');
  assert.equal(formatCents(-300), '-$3.00');
});

test('roundShares rounds to the closest cent and hits the target', () => {
  assert.deepEqual(roundShares([100.4, 200.6], 301).cents, [100, 201]);
  assert.equal(roundShares([100.4, 200.6], 301).tie, null);
  assert.deepEqual(roundShares([], 0).cents, []);
  for (let total = 0; total < 500; total += 7) {
    const w = [3, 5, 11, 0, 2];
    const exact = w.map((x) => (total * x) / 21);
    const { cents } = roundShares(exact, total);
    assert.equal(cents.reduce((a, b) => a + b, 0), total);
    cents.forEach((c, i) => assert.ok(Math.abs(c - exact[i]) < 1));
    assert.equal(cents[3], 0);
  }
});

test('roundShares reports a genuine tie and honours the chosen person', () => {
  const third = 1000 / 3;
  const first = roundShares([third, third, third], 1000);
  assert.deepEqual(first.cents, [334, 333, 333]);
  assert.deepEqual(first.tie, { candidates: [0, 1, 2], extra: 1 });

  assert.deepEqual(roundShares([third, third, third], 1000, 2).cents, [333, 333, 334]);
  // 2 leftover pennies among 3: the chosen person gets one, the next in line the other.
  const two = 1001 / 3;
  assert.deepEqual(roundShares([two, two, two], 1001, 1).cents, [334, 334, 333]);
});

test('roundShares: no tie reported when remainders differ', () => {
  const r = roundShares([10.6, 10.2, 10.2], 31);
  assert.deepEqual(r.cents, [11, 10, 10]);
  assert.equal(r.tie, null);
});
