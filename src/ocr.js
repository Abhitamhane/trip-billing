import { createWorker } from 'tesseract.js';
import { cleanTableImage, cropImage, resizeImage, rotateImage } from './image.js';

const LABELS = {
  thcNumber: ['manifest', 'no'],
  bookingDate: ['manifest', 'date'],
  from: ['manifest', 'from'],
  to: ['manifest', 'to'],
  vehicleNumber: ['vehicle', 'no'],
  freight: ['freight', 'amount'],
  advance: ['freight', 'advance'],
  balance: ['freight', 'balance'],
};
// Labels that are not exported, but mark where a neighbouring value must end.
const OTHER_LABELS = [
  ['manifest', 'time'], ['vendor', 'name'], ['delivery', 'branch'],
  ['driver', 'mobile'], ['vehicle', 'make'], ['loadingcapacity'],
];
// Labels printed side by side, used to measure how tilted the photo is.
const SAME_ROW = [['thcNumber', 'from'], ['from', 'to'], ['freight', 'advance'], ['advance', 'balance']];

const REQUIRED = ['thcNumber', 'bookingDate', 'vehicleNumber', 'from', 'to', 'weight', 'articles', 'freight', 'advance', 'balance'];
const NAMES = {
  thcNumber: 'manifest number', bookingDate: 'manifest date', vehicleNumber: 'vehicle number',
  from: 'origin', to: 'destination', weight: 'total weight', articles: 'total articles',
  freight: 'freight', advance: 'advance', balance: 'balance',
};

function cleanValue(field, value) {
  // With borders removed, a bar or bracket stuck to the end of a place name is a misread "I".
  const repaired = field === 'from' || field === 'to' ? value.replace(/(?<=[A-Z]{2})[|\]]/g, 'I') : value;
  const text = repaired.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
  if (field === 'bookingDate') {
    const match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (!match) return '';
    const [, day, month, year] = match;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== Number(day)) return '';
    return `${day.padStart(2, '0')}-${month.padStart(2, '0')}-${year}`;
  }
  if (field === 'thcNumber') {
    const match = text.match(/^([A-Z]{2,6})[- ]\s*(\d(?:\s*\d){4,11})$/i);
    return match ? `${match[1].toUpperCase()}-${match[2].replace(/\s/g, '')}` : '';
  }
  if (field === 'vehicleNumber') {
    const compact = text.replace(/[\s.-]/g, '').toUpperCase();
    return /^[A-Z]{2}\d{2}[A-Z]{1,3}\d{4}$/.test(compact) ? compact : '';
  }
  if (['freight', 'advance', 'balance', 'weight', 'articles'].includes(field)) {
    return /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text) ? text : '';
  }
  return /^[A-Za-z][A-Za-z .'-]*[A-Za-z]$/.test(text) ? text.toUpperCase() : '';
}

export function readValue(field, text, confidence) {
  let value = cleanValue(field, text);
  let repaired = false;
  if (!value && field === 'vehicleNumber') {
    // Number plates never use the letter I, so a "1" after the series letter is an "L".
    const plate = text.replace(/[^A-Za-z0-9]/g, '').toUpperCase().match(/^([A-Z]{2}\d{2}[A-Z])1(\d{4})$/);
    if (plate) [value, repaired] = [`${plate[1]}L${plate[2]}`, true];
  }
  return value ? { value, confidence, repaired } : null;
}

const letters = word => word.text.toLowerCase().replace(/[^a-z]/g, '');
const centre = box => (box.y0 + box.y1) / 2;

function findLabel(tokens, words) {
  const matches = [];
  for (const first of words) {
    if (letters(first) !== tokens[0]) continue;
    const box = { ...first.bbox };
    const height = box.y1 - box.y0;
    const found = tokens.slice(1).every(token => {
      const next = words.find(word => letters(word) === token &&
        word.bbox.x0 >= box.x1 - height * 0.3 && word.bbox.x0 - box.x1 < height * 2 &&
        Math.abs(centre(word.bbox) - centre(box)) < height);
      if (next) box.x1 = next.bbox.x1;
      return Boolean(next);
    });
    if (found) matches.push(box);
  }
  return matches;
}

function analyse(data) {
  const words = (data.words || []).filter(word => word.bbox && /[A-Za-z0-9-]/.test(word.text));
  const labels = {};
  for (const [field, tokens] of Object.entries(LABELS)) labels[field] = findLabel(tokens, words);
  const all = [...Object.values(labels).flat(), ...OTHER_LABELS.flatMap(tokens => findLabel(tokens, words))];
  const slopes = SAME_ROW.flatMap(([left, right]) => {
    const a = labels[left][0];
    const b = labels[right][0];
    if (!a || !b || b.x0 <= a.x1) return [];
    const slope = (centre(b) - centre(a)) / (b.x0 - a.x0);
    return Math.abs(slope) < 0.08 ? [slope] : [];
  }).sort((a, b) => a - b);
  return { words, labels, all, slope: slopes[Math.floor(slopes.length / 2)] || 0 };
}

// Words on the same printed row as the anchor, to its right and before the next label.
function wordsAfter(anchor, page) {
  const height = anchor.y1 - anchor.y0;
  const startX = (anchor.x0 + anchor.x1) / 2;
  const onRow = box => Math.abs(centre(box) - centre(anchor) - page.slope * (box.x0 - startX)) < height * 0.9;
  const end = Math.min(...page.all.filter(box => box.x0 > anchor.x1 && onRow(box)).map(box => box.x0), Infinity);
  const row = page.words
    .filter(word => word.bbox.x0 > anchor.x1 && word.bbox.x0 < end - height * 0.3 && onRow(word.bbox))
    .sort((a, b) => a.bbox.x0 - b.bbox.x0);
  return { row, end, height };
}

const findTotal = page => page.words.find(word => letters(word) === 'total');

export function readPage(data) {
  const page = analyse(data);
  const readings = {};
  const add = (field, text, confidence) => {
    const reading = readValue(field, text, confidence);
    if (reading) (readings[field] ||= []).push(reading);
  };

  for (const field of Object.keys(LABELS)) {
    for (const label of page.labels[field]) {
      const { row, height } = wordsAfter(label, page);
      if (!row.length || row[0].bbox.x0 - label.x1 > height * 20) continue;
      // Rows can overlap on a curled page, so stay with the word best aligned to the label.
      const offset = (from, to) => Math.abs(centre(to) - centre(from) - page.slope * (to.x0 - from.x0));
      const [first] = row.filter(word => word.bbox.x0 - row[0].bbox.x0 < height)
        .sort((a, b) => offset(label, a.bbox) - offset(label, b.bbox));
      const value = [first];
      for (const word of row) {
        const previous = value.at(-1).bbox;
        if (word.bbox.x0 < previous.x1 - height * 0.5 || offset(previous, word.bbox) > height * 0.5) continue;
        if (word.bbox.x0 - previous.x1 > height * 1.5) break;
        value.push(word);
      }
      add(field, value.map(word => word.text).join(' '), Math.min(...value.map(word => word.confidence)));
    }
  }

  const total = findTotal(page);
  if (total) {
    const numbers = wordsAfter(total.bbox, page).row.filter(word => /\d/.test(word.text));
    if (numbers.length >= 2) {
      add('articles', numbers[0].text, numbers[0].confidence);
      add('weight', numbers[1].text, numbers[1].confidence);
    }
  }
  return readings;
}

// Areas of the page that hold each value, so that they can be read again close up.
export function valueCells(data) {
  const page = analyse(data);
  const cells = [];
  const cell = (fields, anchor, x0, x1) => {
    const height = anchor.y1 - anchor.y0;
    const middle = centre(anchor) + page.slope * ((x0 + x1) / 2 - (anchor.x0 + anchor.x1) / 2);
    if (x1 > x0) cells.push({ fields, x0, x1, y0: middle - height * 1.1, y1: middle + height * 1.1 });
  };

  for (const field of Object.keys(LABELS)) {
    const label = page.labels[field][0];
    if (!label) continue;
    const { row, end, height } = wordsAfter(label, page);
    const start = row[0] ? row[0].bbox.x0 - height : label.x1 + height;
    cell([field], label, Math.max(label.x1 + height * 0.3, start), Math.min(end - height * 0.5, start + height * 11));
  }

  const total = findTotal(page);
  const weightHeader = total && page.words.find(word => letters(word).startsWith('weigh') && word.bbox.y1 < total.bbox.y0);
  if (weightHeader) {
    const height = total.bbox.y1 - total.bbox.y0;
    cell(['articles', 'weight'], total.bbox, total.bbox.x1 + height, weightHeader.bbox.x1 + height);
  }
  return cells;
}

export function combineReadings(passes) {
  const fields = {};
  const warnings = [];
  const readingsFor = field => passes.flatMap(pass => pass[field] || []);

  for (const field of REQUIRED) {
    const readings = readingsFor(field);
    if (!readings.length) continue;
    // "PUNEHUB" and "PUNE HUB" are the same reading with a space lost.
    const scores = new Map();
    for (const { value, confidence, repaired } of readings) {
      const key = value.replace(/\s/g, '');
      const score = scores.get(key) || { value, count: 0, confidence: 0, exact: false };
      if (value.length > score.value.length) score.value = value;
      score.count++;
      score.confidence = Math.max(score.confidence, confidence);
      score.exact ||= !repaired;
      scores.set(key, score);
    }
    const [best, next] = [...scores.values()].sort((a, b) => b.count - a.count || b.confidence - a.confidence);
    const isPlace = field === 'from' || field === 'to';
    fields[field] = isPlace ? best.value.replace(/^([A-Z]{3,})HUB$/, '$1 HUB') : best.value;
    // A value needs two agreeing readings. Stray text often differs every time, so a place
    // only has to beat each alternative. One wrong digit tends to repeat, so numbers,
    // dates and IDs need at least three quarters of the readings to agree.
    const trusted = best.count >= 2 &&
      (isPlace ? best.count > (next?.count || 0) : best.count >= 3 * (readings.length - best.count));
    if (!trusted) {
      warnings.push(scores.size > 1 ? `Conflicting readings for ${NAMES[field]}` : `Verify ${NAMES[field]}: read only once`);
    } else if (!best.exact) {
      warnings.push(`Verify ${NAMES[field]}: an unclear character was corrected`);
    }
  }

  // With no advance, freight and balance match, so prefer a balance reading that does.
  if (!fields.advance && fields.balance !== fields.freight &&
      readingsFor('balance').some(reading => reading.value === fields.freight)) {
    fields.balance = fields.freight;
    warnings.push('Conflicting readings for balance');
  }
  // The advance box is usually blank: equal freight and balance confirm there is none.
  if (!fields.advance && fields.freight && fields.freight === fields.balance) fields.advance = '0';
  if (fields.freight && fields.advance && fields.balance &&
      Math.abs(Number(fields.freight) - Number(fields.advance) - Number(fields.balance)) > 0.01) {
    warnings.push('Freight, advance and balance do not match');
  }
  for (const field of REQUIRED) {
    if (!fields[field]) warnings.push(`Missing ${NAMES[field]}`);
  }
  return { fields, warnings };
}

function labelScore(data) {
  const page = analyse(data);
  return page.all.length + (findTotal(page) ? 1 : 0);
}

/**
 * Reads one slip. `load(width)` returns the photo's pixels scaled to about that width,
 * and `recognize(image, pageSegmentationMode)` returns Tesseract page data.
 */
export async function readSlip(load, recognize, onProgress = () => {}) {
  const cleaned = image => ({ ...image, data: cleanTableImage(image.data, image.width, image.height) });

  // Photos are often taken sideways, so find the turn that makes the labels readable.
  const preview = await load(1600);
  let turn = 0;
  let bestScore = -1;
  for (const candidate of [0, 90, 270, 180]) {
    const score = labelScore(await recognize(cleaned(rotateImage(preview, candidate)), '11'));
    if (score > bestScore) [turn, bestScore] = [candidate, score];
    if (score >= 4) break;
  }
  onProgress(20);

  const sideways = turn === 90 || turn === 270;
  const photo = rotateImage(await load(sideways ? 3200 * preview.width / preview.height : 3200), turn);
  const clean = cleaned(photo);

  const pages = [];
  for (const mode of ['11', '3']) {
    pages.push(await recognize(clean, mode));
    onProgress(20 + pages.length * 30);
  }
  const passes = pages.map(readPage);

  const cells = valueCells(pages[0]);
  for (const [index, area] of cells.entries()) {
    // The untouched photo sometimes shows a digit that border removal has damaged.
    for (const source of [clean, photo]) {
      const data = await recognize(cropImage(source, area), '7');
      const text = data.text.trim();
      const parts = area.fields.length > 1 ? text.match(/\d+(?:\.\d+)?/g) || [] : [text];
      if (parts.length !== area.fields.length) continue;
      passes.push(Object.fromEntries(area.fields.flatMap((field, position) => {
        const reading = readValue(field, parts[position], data.confidence);
        return reading ? [[field, [reading]]] : [];
      })));
    }
    onProgress(80 + Math.round((index + 1) * 20 / cells.length));
  }

  return { text: pages[0].text, ...combineReadings(passes) };
}

export async function scanImage(file, onProgress) {
  const bitmap = await createImageBitmap(file);
  let worker;
  try {
    worker = await createWorker('eng');
    const draw = width => {
      const height = Math.max(1, Math.round(bitmap.height * width / bitmap.width));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Unable to prepare image');
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, width, height);
      return context.getImageData(0, 0, width, height);
    };
    // The canvas only shrinks large photos; enlarging is done by resizeImage.
    const load = requested => {
      const width = Math.round(Math.min(requested, bitmap.width * 2.5));
      return width < bitmap.width ? draw(width) : resizeImage(draw(bitmap.width), width);
    };
    const recognize = async ({ data, width, height }, mode) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
      await worker.setParameters({ tessedit_pageseg_mode: mode });
      return (await worker.recognize(canvas)).data;
    };
    return await readSlip(load, recognize, onProgress);
  } finally {
    bitmap.close();
    await worker?.terminate();
  }
}
