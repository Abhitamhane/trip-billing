import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDocumentPdf } from './documentPdf.js';
import { EMPTY_LINE, documentError, documentTotals, newDocument, nextNumber } from './documents.js';

const line = { ...EMPTY_LINE, from: 'PUNE HUB', to: 'MOSHI', freight: '1001' };
const quotation = changes => ({
  ...newDocument('estimate', [], { date: '2027-01-01' }), customerName: 'Acme', lines: [line], ...changes,
});

test('continues numbering from the highest saved number', () => {
  assert.equal(nextNumber('INV', []), 'INV-001');
  assert.equal(nextNumber('INV', [{ number: 'INV-009' }, { number: 'INV-002' }]), 'INV-010');
});

test('adds optional GST and rounds the total to whole rupees', () => {
  assert.deepEqual(documentTotals(quotation()), { subtotal: 1001, tax: 0, roundOff: 0, total: 1001 });
  assert.deepEqual(documentTotals(quotation({ gstRate: '5' })), { subtotal: 1001, tax: 50.05, roundOff: -0.05, total: 1051 });
});

test('refuses a reused number, a missing customer and a line without freight', () => {
  const saved = quotation();
  assert.equal(documentError(saved, [saved]), '');
  assert.match(documentError(quotation({ id: 'other' }), [saved]), /already used/);
  assert.match(documentError(quotation({ customerName: ' ' }), []), /customer/);
  assert.match(documentError(quotation({ lines: [EMPTY_LINE] }), []), /at least one line/);
  assert.match(documentError(quotation({ lines: [line, { ...EMPTY_LINE, from: 'PUNE' }] }), []), /freight/);
});

test('puts the heading, every line and the total with GST in the PDF', () => {
  const lines = Array.from({ length: 60 }, (_, index) => ({ ...line, vehicleNumber: `MH14AB${1000 + index}` }));
  const doc = buildDocumentPdf(quotation({ lines, gstRate: '18' }));
  const text = doc.output();
  assert.ok(doc.getNumberOfPages() > 1);
  for (const expected of ['QUOTATION', 'QT-001', 'Acme', 'MH14AB1000', 'MH14AB1059', 'GST 18%', '70,871.00']) {
    assert.ok(text.includes(expected), expected);
  }
});
