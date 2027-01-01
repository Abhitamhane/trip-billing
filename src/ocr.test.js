import test from 'node:test';
import assert from 'node:assert/strict';
import { duplicateSlips, editError, hasThcNumber, sortTrips } from './config.js';
import { runInParallel } from './parallel.js';
import { cleanTableImage, rotateImage } from './image.js';
import { combineReadings, readPage, readValue } from './ocr.js';

const word = (text, x0, y0) =>
  ({ text, confidence: 95, bbox: { x0, y0, x1: x0 + text.length * 12, y1: y0 + 20 } });
const words = (text, x0, y0) => text.split(' ').map(part => {
  const result = word(part, x0, y0);
  x0 = result.bbox.x1 + 8;
  return result;
});
const values = readings => Object.fromEntries(
  Object.entries(readings).map(([field, [reading]]) => [field, reading.value]),
);

const slip = {
  thcNumber: 'PNE-91201444', bookingDate: '11-12-2026', vehicleNumber: 'MH14JL9364',
  from: 'PUNE HUB', to: 'SAWARDARI', weight: '1100', articles: '30', freight: '900', balance: '900',
};
const pass = overrides => Object.fromEntries(Object.entries({ ...slip, ...overrides })
  .map(([field, value]) => [field, [{ value, confidence: 90 }]]));

test('pairs each label with the value on its row and reads totals, not consignment rows', () => {
  const result = readPage({
    words: [
      ...words('Manifest No', 0, 0), word('PNE-91201444', 200, 0),
      ...words('Manifest From', 500, 0), ...words('PUNE HUB', 700, 0),
      ...words('Manifest To', 1000, 0), word('SAWARDARI', 1200, 0),
      ...words('Freight Amount', 0, 40), word('900', 200, 40),
      ...words('Freight Advance', 500, 40),
      ...words('Freight Balance', 1000, 40), word('900', 1200, 40),
      word('10', 200, 200), word('500', 300, 200),
      word('Total', 0, 300), word('30', 200, 300), word('1100', 300, 300),
    ],
  });
  assert.deepEqual(values(result), {
    thcNumber: 'PNE-91201444', from: 'PUNE HUB', to: 'SAWARDARI',
    freight: '900', balance: '900', articles: '30', weight: '1100',
  });
});

test('repairs an "L" read as "1" in a number plate and marks it', () => {
  assert.deepEqual(readValue('vehicleNumber', 'MH14J19364', 80),
    { value: 'MH14JL9364', confidence: 80, repaired: true });
});

test('accepts agreeing readings with no advance', () => {
  const result = combineReadings([pass(), pass()]);
  assert.deepEqual(result.fields, { ...slip, advance: '0' });
  assert.deepEqual(result.warnings, []);
});

test('does not let differing stray text block a matching place name', () => {
  const result = combineReadings([pass({ from: 'PUNEHUB' }), pass({ from: 'PUNEHUB' }),
    pass({ from: 'GILES EE' }), pass({ from: 'PUNERUB' })]);
  assert.equal(result.fields.from, 'PUNE HUB');
  assert.deepEqual(result.warnings, []);
});

test('fills the default vehicle number only when none was read', () => {
  const { vehicleNumber, ...unread } = pass();
  const missing = combineReadings([unread, unread]);
  assert.equal(missing.fields.vehicleNumber, 'MH14JL9364');
  assert.equal(missing.defaultVehicle, true);
  assert.deepEqual(missing.warnings, []);
  const other = combineReadings([pass({ vehicleNumber: 'MH12AB1234' }), pass({ vehicleNumber: 'MH12AB1234' })]);
  assert.equal(other.fields.vehicleNumber, 'MH12AB1234');
  assert.equal(other.defaultVehicle, false);
});

test('flags evenly split and single readings', () => {
  const split = combineReadings([pass(), pass(), pass({ weight: '1000' }), pass({ weight: '1000' })]);
  assert.ok(split.warnings.includes('Conflicting readings for total weight'));
  assert.ok(combineReadings([pass()]).warnings.includes('Verify total weight: read only once'));
  const repeated = combineReadings([pass(), pass(), pass(), pass({ weight: '1700' }), pass({ weight: '1700' })]);
  assert.ok(repeated.warnings.includes('Conflicting readings for total weight'));
});

test('ignores any advance and bills the full freight, flagging a different printed balance', () => {
  const result = combineReadings([pass({ advance: '100', balance: '800' }), pass({ advance: '100', balance: '800' })]);
  assert.equal(result.fields.advance, '0');
  assert.equal(result.fields.balance, '900');
  assert.deepEqual(result.warnings, ['Verify freight: the printed balance is different']);
});

test('matches a THC number already in the register however it was typed', () => {
  assert.equal(hasThcNumber([slip], ' pne 91201444'), true);
  assert.equal(hasThcNumber([slip], 'PNE-91201445'), false);
  assert.equal(hasThcNumber([{ thcNumber: '' }], ''), false);
});

test('picks out slips already registered and later copies, keeping the first', () => {
  const item = (thcNumber, status = 'Needs review') => ({ status, fields: { thcNumber } });
  const registered = item('PNE-1', 'Duplicate');
  const first = item('PNE-2');
  const copy = item('pne 2');
  const items = [registered, first, copy, item(''), item(''), { status: 'Waiting' }];
  assert.deepEqual([...duplicateSlips(items, [{ thcNumber: 'PNE-1' }])], [registered, copy]);
});

test('allows an edit that keeps its own THC number but not one that takes another', () => {
  const original = { thcNumber: 'PNE-1', vehicleNumber: 'MH14AB1234' };
  const trips = [original, { thcNumber: 'PNE-2' }];
  assert.equal(editError(trips, original, { ...original, freight: '900' }), '');
  assert.match(editError(trips, original, { ...original, thcNumber: 'pne 2' }), /already in the billing register/);
  assert.match(editError(trips, original, { thcNumber: '', vehicleNumber: '' }), /Enter at least/);
});

test('sorts by booking date, then THC number, with undated trips last', () => {
  const trip = (bookingDate, thcNumber) => ({ bookingDate, thcNumber });
  const sorted = sortTrips([trip('', 'PNE-1'), trip('02-01-2027', 'PNE-3'),
    trip('15-12-2026', 'PNE-10'), trip('15-12-2026', 'PNE-9')]);
  assert.deepEqual(sorted.map(({ thcNumber }) => thcNumber), ['PNE-9', 'PNE-10', 'PNE-3', 'PNE-1']);
});

test('reads several slips at once and hands each over as soon as it is done', async () => {
  const finished = [];
  let running = 0;
  let most = 0;
  await runInParallel([30, 5, 5, 5], 2, async (delay, position) => {
    most = Math.max(most, ++running);
    await new Promise(resolve => setTimeout(resolve, delay));
    running--;
    finished.push(position);
  });
  assert.equal(most, 2);
  assert.deepEqual(finished, [1, 2, 3, 0]);
});

test('turns a sideways image clockwise', () => {
  const data = new Uint8ClampedArray([1, 1, 1, 255, 2, 2, 2, 255]);
  const turned = rotateImage({ data, width: 2, height: 1 }, 90);
  assert.equal(turned.width, 1);
  assert.equal(turned.height, 2);
  assert.deepEqual([turned.data[0], turned.data[4]], [1, 2]);
});

test('erases table borders but keeps text strokes', () => {
  const size = 200;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  const paint = (x, y) => data.set([0, 0, 0, 255], (y * size + x) * 4);
  for (let x = 0; x < size; x++) paint(x, 50);
  for (let x = 90; x < 100; x++) paint(x, 120);
  const output = cleanTableImage(data, size, size);
  assert.equal(output[(50 * size + 95) * 4], 255);
  assert.equal(output[(120 * size + 95) * 4], 0);
});
