import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanUsername, venmoLink } from '../js/venmo.js';

test('cleanUsername strips @ and rejects junk', () => {
  assert.equal(cleanUsername('@Ann-Lee'), 'Ann-Lee');
  assert.equal(cleanUsername('  bo_99 '), 'bo_99');
  assert.equal(cleanUsername(''), '');
  assert.equal(cleanUsername('has space'), '');
  assert.equal(cleanUsername('evil&amount=999'), '');
});

test('request link has every field Venmo needs, URL-encoded', () => {
  const url = new URL(venmoLink('charge', '@bo_99', 2287, "Joe's Pizza & beer"));
  assert.equal(url.origin + url.pathname, 'https://venmo.com/');
  assert.equal(url.searchParams.get('txn'), 'charge');
  assert.equal(url.searchParams.get('recipients'), 'bo_99');
  assert.equal(url.searchParams.get('amount'), '22.87');
  assert.equal(url.searchParams.get('note'), "Joe's Pizza & beer");
  assert.equal(url.searchParams.get('audience'), 'private');
});

test('pay link, default note, and cases with no link', () => {
  const url = new URL(venmoLink('pay', 'Ann-Lee', 500, '  '));
  assert.equal(url.searchParams.get('txn'), 'pay');
  assert.equal(url.searchParams.get('amount'), '5.00');
  assert.equal(url.searchParams.get('note'), 'Bill split');
  assert.equal(venmoLink('pay', '', 500, 'x'), null);
  assert.equal(venmoLink('pay', 'ann', 0, 'x'), null);
  assert.equal(venmoLink('charge', 'ann', -100, 'x'), null);
});
