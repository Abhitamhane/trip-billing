import test from 'node:test';
import assert from 'node:assert/strict';
import { findTotalRowCrop, mergeFocusedResult, mergeOcrResults, parseOcrData } from './ocr.js';

const line = (text, confidence = 95) => ({ text, confidence });

test('uses manifest and total rows rather than consignment rows', () => {
  const result = parseOcrData({
    lines: [
      line('Manifest No: PNE-91201444'),
      line('Manifest Date: 11/12/2026'),
      line('Manifest From: PUNE HUB'),
      line('Manifest To: SAWARDARI'),
      line('Vehicle No: MH14JL9364'),
      line('Freight Amount: 900'),
      line('Freight Balance: 900'),
      line('05/12/2026 10 500'),
      line('09/12/2026 20 600'),
      line('Total 30 1100'),
    ],
  });
  assert.deepEqual(result.fields, {
    thcNumber: 'PNE-91201444', bookingDate: '11-12-2026', from: 'PUNE HUB',
    to: 'SAWARDARI', vehicleNumber: 'MH14JL9364', freight: '900',
    balance: '900', articles: '30', weight: '1100', advance: '0',
  });
  assert.deepEqual(result.warnings, []);
});

test('flags conflicting and low-confidence readings instead of silently saving', () => {
  const result = parseOcrData({
    lines: [
      line('Manifest No: CKN-91273425', 30),
      line('Manifest No: CKN-91273422', 94),
      line('Manifest From: BHAMBOL', 48),
      line('Printed date: 31/12/2026'),
      line('Freight Amount: 4:32PM'),
    ],
  });
  assert.equal(result.fields.thcNumber, 'CKN-91273422');
  assert.equal(result.fields.bookingDate, undefined);
  assert.equal(result.fields.freight, undefined);
  assert.ok(result.warnings.includes('Conflicting readings for manifest number'));
  assert.ok(result.warnings.includes('Low-confidence origin'));
  assert.ok(result.warnings.includes('Missing total weight'));
});

test('does not assume an unread advance or derive one from an inconsistent balance', () => {
  const result = parseOcrData({
    lines: [line('Freight Amount: 500'), line('Freight Balance: 600')],
  });
  assert.equal(result.fields.advance, undefined);
  assert.ok(result.warnings.includes('Missing advance'));
});

test('reads an adjacent labelled value without treating nearby labels as values', () => {
  const result = parseOcrData({
    lines: [
      { ...line('Manifest To'), bbox: { x0: 0, y0: 10, x1: 100, y1: 30 } },
      { ...line('CHAKAN'), bbox: { x0: 120, y0: 12, x1: 180, y1: 30 } },
    ],
  });
  assert.equal(result.fields.to, 'CHAKAN');
});

test('joins spaces inside a manifest number without accepting a consignment number', () => {
  const result = parseOcrData({
    lines: [line('Manifest No: PNE-91 201444'), line('Consignment No: CKN-12802272')],
  });
  assert.equal(result.fields.thcNumber, 'PNE-91201444');
});

test('rejects a manifest number truncated by an unrecognized character', () => {
  const result = parseOcrData({ lines: [line('Manifest No: PNE-912014g9')] });
  assert.equal(result.fields.thcNumber, undefined);
  assert.ok(result.warnings.includes('Missing manifest number'));
});

test('rejects suspicious partial numeric readings', () => {
  const result = parseOcrData({ lines: [line('Freight Amount: 00')] });
  assert.equal(result.fields.freight, undefined);
  assert.ok(result.warnings.includes('Missing freight'));
});

test('compares resized scans and requires review for conflicts or single-pass values', () => {
  const original = parseOcrData({
    lines: [line('Manifest No: PNE-91201444'), line('Freight Amount: 900')],
  });
  const resized = parseOcrData({
    lines: [
      line('Manifest No: PNE-91201444'),
      line('Manifest Date: 11/12/2026'),
      line('Freight Amount: 800'),
    ],
  });
  const result = mergeOcrResults(original, resized);
  assert.equal(result.fields.thcNumber, 'PNE-91201444');
  assert.equal(result.fields.bookingDate, '11-12-2026');
  assert.equal(result.fields.freight, '900');
  assert.ok(result.warnings.includes('Verify manifest date: only one scan read it'));
  assert.ok(result.warnings.includes('Conflicting readings for freight'));
  assert.ok(!result.warnings.includes('Missing manifest date'));
});

test('suggests an unlabelled date in the manifest header, but requires verification', () => {
  const boxed = (text, x0, y0, x1, y1, confidence = 95) =>
    ({ text, confidence, bbox: { x0, y0, x1, y1 } });
  const lines = [
    boxed('Manifest No', 97, 91, 231, 114),
    boxed('CKN-91273425', 370, 104, 529, 131, 30),
    boxed('23/12/2026', 368, 140, 485, 163),
    boxed('Freight Amount', 92, 198, 270, 223),
    boxed('Manifest No: CKN-91273422', 82, 346, 374, 371),
    boxed('24/12/2026', 358, 473, 470, 491),
  ];
  const result = parseOcrData({ lines });
  assert.equal(result.fields.bookingDate, '23-12-2026');
  assert.ok(result.warnings.includes('Verify manifest date: label was not read'));
  assert.ok(mergeOcrResults(result, result).warnings.includes('Verify manifest date: label was not read'));

  const ambiguous = parseOcrData({ lines: [...lines, boxed('22/12/2026', 368, 166, 485, 190)] });
  assert.equal(ambiguous.fields.bookingDate, undefined);
  assert.ok(ambiguous.warnings.includes('Missing manifest date'));
  assert.equal(parseOcrData({ lines: lines.filter(entry => entry.text !== 'Freight Amount') }).fields.bookingDate, undefined);
});

test('enhanced candidates never silently replace or fill a field', () => {
  const original = parseOcrData({ lines: [line('Manifest From: BHAMBOL', 48)] });
  const result = mergeFocusedResult(original, 'from', '| BHAMBOLI');
  assert.equal(result.fields.from, 'BHAMBOLI');
  assert.ok(result.warnings.includes('Verify origin: enhanced scan disagrees'));
  assert.ok(result.warnings.includes('Low-confidence origin'));

  const vehicle = mergeFocusedResult(result, 'vehicleNumber', 'MH14JL9364');
  assert.equal(vehicle.fields.vehicleNumber, 'MH14JL9364');
  assert.ok(vehicle.warnings.includes('Verify vehicle number: enhanced scan found a value'));
  assert.ok(!vehicle.warnings.includes('Missing vehicle number'));
  assert.deepEqual(mergeFocusedResult(result, 'vehicleNumber', 'MH14J19364'), result);
});

test('locates the last table row only when table headers and signature are present', () => {
  const boxed = (text, x0, y0, x1, y1) =>
    ({ text, confidence: 95, bbox: { x0, y0, x1, y1 } });
  const lines = [
    boxed('Consignm | No. of | Actual', 367, 391, 634, 415),
    boxed('Articl', 496, 417, 549, 435),
    boxed('Weigh', 571, 420, 630, 440),
    boxed('THC/Manifest Created | PRAKASH', 69, 580, 464, 601),
  ];
  assert.deepEqual(findTotalRowCrop({ lines }), { x0: 351, x1: 633, y0: 526, y1: 556 });
  assert.equal(findTotalRowCrop({ lines: lines.slice(0, -1) }), null);
  assert.equal(findTotalRowCrop({ lines: lines.filter(entry => entry.text !== 'Weigh') }), null);
});

test('accepts a clearly labelled total row without using a consignment row', () => {
  const result = parseOcrData({ lines: [line('23/12/2026 1 20'), line('Total 3 | 40')] });
  assert.equal(result.fields.articles, '3');
  assert.equal(result.fields.weight, '40');
  const noLabel = parseOcrData({ lines: [line('23/12/2026 1 20')] });
  assert.equal(noLabel.fields.articles, undefined);
  assert.equal(noLabel.fields.weight, undefined);
});
