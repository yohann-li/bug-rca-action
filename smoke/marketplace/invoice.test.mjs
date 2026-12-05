import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invoiceCents } from './invoice.mjs';

test('applies the fee once to a two-line invoice subtotal', () => {
  assert.equal(invoiceCents([5, 5], 10), 11);
});

test('applies the fee to a one-line invoice', () => {
  assert.equal(invoiceCents([10], 10), 11);
});
