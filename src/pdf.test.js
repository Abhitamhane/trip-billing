import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBillPdf } from './pdf.js';

test('puts every trip, the totals and the amount in words in the PDF', () => {
  const trips = Array.from({ length: 60 }, (_, index) => ({
    thcNumber: `PNE-${91200000 + index}`, from: 'PUNE HUB', to: 'MOSHI', freight: '1000', advance: '100', balance: '900',
  }));
  const doc = buildBillPdf(trips, { billDate: '01-01-2027', customer: 'Option Transport' });
  const text = doc.output();
  assert.ok(doc.getNumberOfPages() > 1);
  assert.ok(text.includes('PNE-91200000') && text.includes('PNE-91200059'));
  assert.ok(text.includes('(54000)'));
  assert.ok(text.includes('Amount In Words: Fifty Four'));
  assert.ok(text.includes(`Page ${doc.getNumberOfPages()} of ${doc.getNumberOfPages()}`));
});
