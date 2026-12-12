import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSplit, itemAmounts } from '../js/split.js';

const people = [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bo' }, { id: 'c', name: 'Cy' }];
const bill = (overrides = {}) => ({
  title: '',
  people,
  items: [],
  tax: { mode: 'percent', value: '' },
  tip: { mode: 'percent', value: '', base: 'pretax' },
  fees: '',
  discount: '',
  payer: null,
  pennyTo: null,
  ...overrides,
});
const item = (price, ids, extra = {}) => ({ id: Math.random().toString(36), name: 'x', qty: '1', price, mode: 'each', people: ids, ...extra });
const sum = (r) => r.people.reduce((a, p) => a + p.total, 0);

test('unit price vs line total', () => {
  assert.deepEqual(itemAmounts({ qty: '3', price: '4.50', mode: 'each' }), { line: 1350, unit: 450, qty: 3 });
  assert.deepEqual(itemAmounts({ qty: '3', price: '13.50', mode: 'total' }), { line: 1350, unit: 450, qty: 3 });
  assert.equal(itemAmounts({ qty: '', price: '5', mode: 'each' }).line, 500);
  assert.equal(itemAmounts({ qty: '0', price: '5', mode: 'each' }).line, 500);
});

test('shared item splits evenly with pennies accounted for', () => {
  const r = computeSplit(bill({ items: [item('10', ['a', 'b', 'c'])] }));
  assert.deepEqual(r.people.map((p) => p.total), [334, 333, 333]);
  assert.equal(r.total, 1000);
});

test('tax and tip follow what each person ordered', () => {
  const r = computeSplit(bill({
    items: [item('30', ['a']), item('10', ['b'])],
    tax: { mode: 'percent', value: '10' },
    tip: { mode: 'percent', value: '20', base: 'pretax' },
  }));
  assert.equal(r.tax, 400);
  assert.equal(r.tip, 800);
  assert.deepEqual(r.people.map((p) => p.total), [3900, 1300, 0]);
  assert.equal(sum(r), r.total);
});

test('tip on post-tax total', () => {
  const r = computeSplit(bill({
    items: [item('100', ['a'])],
    tax: { mode: 'percent', value: '10' },
    tip: { mode: 'percent', value: '20', base: 'posttax' },
  }));
  assert.equal(r.tip, 2200);
});

test('dollar tax, fees and discount', () => {
  const r = computeSplit(bill({
    items: [item('20', ['a']), item('20', ['b']), item('20', ['c'])],
    tax: { mode: 'amount', value: '3.01' },
    fees: '5',
    discount: '6',
  }));
  assert.equal(r.total, 6000 - 600 + 301 + 500);
  assert.equal(sum(r), r.total);
});

test('discount never goes below zero', () => {
  const r = computeSplit(bill({ items: [item('5', ['a'])], discount: '20' }));
  assert.equal(r.discount, 500);
  assert.equal(r.total, 0);
});

test('unassigned items are reported, not split', () => {
  const r = computeSplit(bill({ items: [item('10', ['a']), item('7', [])] }));
  assert.equal(r.unassigned, 700);
  assert.equal(r.total, 1000);
});

test('assignments to removed people are ignored', () => {
  const r = computeSplit(bill({ items: [item('10', ['a', 'gone'])] }));
  assert.equal(r.people[0].total, 1000);
});

test('awkward numbers still add up to the penny', () => {
  for (let i = 0; i < 200; i++) {
    const items = Array.from({ length: 5 }, (_, k) =>
      item(((i * 7 + k * 13) % 4000 / 100).toFixed(2), people.filter((_, j) => (i + k + j) % 3 !== 0).map((p) => p.id)));
    const r = computeSplit(bill({
      items,
      tax: { mode: 'percent', value: '8.875' },
      tip: { mode: 'percent', value: '18', base: i % 2 ? 'posttax' : 'pretax' },
      fees: '2.99',
      discount: '1.50',
    }));
    assert.equal(sum(r), r.total);
  }
});

test('the odd penny can be given to someone else', () => {
  const r = computeSplit(bill({ items: [item('10', ['a', 'b', 'c'])], pennyTo: 'c' }));
  assert.deepEqual(r.people.map((p) => p.total), [333, 333, 334]);
  assert.deepEqual(r.penny, { cents: 1, candidates: ['a', 'b', 'c'], receivers: ['c'] });
});

test('no penny question when it splits evenly', () => {
  assert.equal(computeSplit(bill({ items: [item('9', ['a', 'b', 'c'])] })).penny, null);
});

test('the same person does not eat a penny on every item', () => {
  // Three $10 items each split three ways: rounding per item would cost one person 3¢.
  const r = computeSplit(bill({ items: [item('10', ['a', 'b', 'c']), item('10', ['a', 'b', 'c']), item('10', ['a', 'b', 'c'])] }));
  assert.deepEqual(r.people.map((p) => p.total), [1000, 1000, 1000]);
  assert.equal(r.penny, null);
});

test('everyone is within 1 cent of their exact share and breakdowns add up', () => {
  for (let i = 0; i < 200; i++) {
    const items = Array.from({ length: 4 }, (_, k) =>
      item(((i * 11 + k * 17) % 5000 / 100).toFixed(2), people.filter((_, j) => (i + k + j) % 4 !== 0).map((p) => p.id)));
    const r = computeSplit(bill({ items, tax: { mode: 'percent', value: '7.25' }, tip: { mode: 'percent', value: '18', base: 'pretax' }, fees: '1.99', discount: ((i * 7) % 900 / 100).toFixed(2) }));
    const exactSub = people.map((p) => items.reduce((a, it) => {
      const line = Math.round(parseFloat(it.price) * 100);
      return a + (it.people.includes(p.id) ? line / it.people.length : 0);
    }, 0));
    people.forEach((_, j) => {
      const exact = r.subtotal ? (exactSub[j] * r.total) / r.subtotal : r.total / people.length;
      const p = r.people[j];
      assert.ok(Math.abs(p.total - exact) < 1, `person ${j} off by ${p.total - exact}`);
      const listed = p.items.reduce((a, l) => a + l.cents, 0) - p.discount + p.tax + p.tip + p.fees + p.rounding;
      assert.equal(listed, p.total);
    });
  }
});
