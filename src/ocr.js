import { createWorker } from 'tesseract.js';

const LABELS = {
  thcNumber: /\b(?:manifest|thc)\s*(?:no\.?|number)\s*[:#-]?\s*/i,
  bookingDate: /\b(?:manifest|booking)\s*date\s*[:#-]?\s*/i,
  from: /\bmanifest\s*from\s*[:#-]?\s*/i,
  to: /\bmanifest\s*to\s*[:#-]?\s*/i,
  vehicleNumber: /\bvehicle\s*(?:no\.?|number)\s*[:#-]?\s*/i,
  freight: /\bfreight\s*amount\s*[:#-]?\s*/i,
  advance: /\bfreight\s*advance\s*[:#-]?\s*/i,
  balance: /\bfreight\s*balance\s*[:#-]?\s*/i,
};

const REQUIRED = ['thcNumber', 'bookingDate', 'vehicleNumber', 'from', 'to', 'weight', 'articles', 'freight', 'advance', 'balance'];
const NAMES = {
  thcNumber: 'manifest number', bookingDate: 'manifest date', vehicleNumber: 'vehicle number',
  from: 'origin', to: 'destination', weight: 'total weight', articles: 'total articles',
  freight: 'freight', advance: 'advance', balance: 'balance',
};

function isLabel(text) {
  return Object.values(LABELS).some(pattern => pattern.test(text)) ||
    /\b(?:vendor|driver|delivery|loading|vehicle make|manifest time|remarks)\b/i.test(text);
}

function cleanValue(field, value) {
  const text = value.replace(/^[\s:|#-]+|[\s|]+$/g, '').trim();
  if (field === 'bookingDate') {
    const match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/);
    if (!match) return '';
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
    return `${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}-${match[3]}`;
  }
  if (field === 'thcNumber') {
    const match = text.match(/^([A-Z]{2,6})[- ]\s*(\d(?:\s*\d){4,11})(?![A-Za-z0-9])(?!\s*\d)/i);
    return match ? `${match[1].toUpperCase()}-${match[2].replace(/\s/g, '')}` : '';
  }
  if (field === 'vehicleNumber') return text.match(/^[A-Z]{2}\s*\d{2}\s*[A-Z]{1,3}\s*\d{4}\b/i)?.[0].replace(/\s/g, '').toUpperCase() || '';
  if (['freight', 'advance', 'balance', 'weight', 'articles'].includes(field)) {
    return text.match(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?(?![\d.:A-Za-z])/)?.[0] || '';
  }
  if (isLabel(text) || !/^[A-Za-z][A-Za-z .'-]*$/.test(text)) return '';
  return text.toUpperCase();
}

function lineConfidence(line) {
  return Number.isFinite(line.confidence) ? line.confidence : 0;
}

function rightOfLabel(label, lines) {
  if (!label.bbox) return null;
  const height = Math.max(1, label.bbox.y1 - label.bbox.y0);
  const candidates = lines.filter(line => {
    if (line === label || !line.bbox || isLabel(line.text)) return false;
    const dx = line.bbox.x0 - label.bbox.x1;
    const dy = (line.bbox.y0 + line.bbox.y1 - label.bbox.y0 - label.bbox.y1) / 2;
    return dx >= 0 && dx < height * 15 && Math.abs(dy) < height * 0.7;
  });
  return candidates.sort((a, b) => a.bbox.x0 - b.bbox.x0)[0] || null;
}

function collectCandidates(field, lines) {
  const candidates = [];
  for (const line of lines) {
    const match = LABELS[field].exec(line.text);
    if (!match) continue;
    const inline = line.text.slice(match.index + match[0].length).trim();
    const inlineValue = cleanValue(field, inline);
    if (inlineValue) {
      candidates.push({ value: inlineValue, confidence: lineConfidence(line) });
      continue;
    }
    const adjacent = rightOfLabel(line, lines);
    const value = adjacent && cleanValue(field, adjacent.text);
    if (value) candidates.push({ value, confidence: Math.min(lineConfidence(line), lineConfidence(adjacent)) });
  }
  return candidates;
}

function totalCandidates(lines, words) {
  const total = lines.find(line => /\btotal\b/i.test(line.text) && !/\bfreight\b/i.test(line.text));
  if (!total) return {};
  const inline = total.text.match(/\btotal\b\s*[:|]?\s*(\d+)\s*[| ]+\s*(\d+(?:\.\d+)?)/i);
  if (inline) return {
    articles: { value: inline[1], confidence: lineConfidence(total) },
    weight: { value: inline[2], confidence: lineConfidence(total) },
  };
  if (!total.bbox) return {};
  const height = Math.max(1, total.bbox.y1 - total.bbox.y0);
  const values = words.filter(word => word.bbox && word.bbox.x0 > total.bbox.x1 &&
    Math.abs((word.bbox.y0 + word.bbox.y1 - total.bbox.y0 - total.bbox.y1) / 2) < height * 1.5 &&
    /^\d+(?:\.\d+)?$/.test(word.text))
    .sort((a, b) => a.bbox.x0 - b.bbox.x0);
  if (values.length < 2) return {};
  return {
    articles: { value: values[0].text, confidence: Math.min(lineConfidence(total), lineConfidence(values[0])) },
    weight: { value: values[1].text, confidence: Math.min(lineConfidence(total), lineConfidence(values[1])) },
  };
}

function unlabelledHeaderDate(lines) {
  const manifest = lines.find(line => line.bbox && LABELS.thcNumber.test(line.text));
  const freight = lines.find(line => line.bbox && LABELS.freight.test(line.text) &&
    manifest && line.bbox.y0 > manifest.bbox.y0);
  if (!manifest || !freight) return '';
  const number = rightOfLabel(manifest, lines);
  if (!number?.bbox || !cleanValue('thcNumber', number.text)) return '';
  const tolerance = (manifest.bbox.y1 - manifest.bbox.y0) * 2;
  const dates = lines.filter(line => line.bbox && line.bbox.y0 > manifest.bbox.y1 &&
    line.bbox.y1 < freight.bbox.y0 &&
    Math.abs(line.bbox.x0 - number.bbox.x0) <= tolerance &&
    !isLabel(line.text))
    .map(line => cleanValue('bookingDate', line.text.trim()))
    .filter(Boolean);
  const unique = [...new Set(dates)];
  return unique.length === 1 ? unique[0] : '';
}

export function parseOcrData(data) {
  const lines = (data.lines || []).filter(line => line?.text?.trim());
  const words = (data.words || []).filter(word => word?.text?.trim());
  const fields = {};
  const warnings = [];

  for (const field of Object.keys(LABELS)) {
    const candidates = collectCandidates(field, lines).sort((a, b) => b.confidence - a.confidence);
    if (!candidates.length) continue;
    fields[field] = candidates[0].value;
    if (new Set(candidates.map(candidate => candidate.value)).size > 1) {
      warnings.push(`Conflicting readings for ${NAMES[field]}`);
    } else if (candidates[0].confidence < 85) {
      warnings.push(`Low-confidence ${NAMES[field]}`);
    }
  }

  if (!fields.bookingDate) {
    const date = unlabelledHeaderDate(lines);
    if (date) {
      fields.bookingDate = date;
      warnings.push('Verify manifest date: label was not read');
    }
  }

  for (const [field, candidate] of Object.entries(totalCandidates(lines, words))) {
    fields[field] = candidate.value;
    if (candidate.confidence < 85) warnings.push(`Low-confidence ${NAMES[field]}`);
  }

  if (fields.freight && fields.balance && !fields.advance && Number(fields.freight) >= Number(fields.balance)) {
    fields.advance = String(Number((Number(fields.freight) - Number(fields.balance)).toFixed(2)));
  }
  if (fields.freight && fields.advance && fields.balance &&
      Math.abs(Number(fields.freight) - Number(fields.advance) - Number(fields.balance)) > 0.01) {
    warnings.push('Freight, advance and balance do not match');
  }
  for (const field of REQUIRED) {
    if (!fields[field]) warnings.push(`Missing ${NAMES[field]}`);
  }
  return { fields, warnings };
}

export function mergeFocusedResult(result, field, text) {
  const value = cleanValue(field, text.trim());
  if (!value || value === result.fields[field]) return result;
  return {
    fields: { ...result.fields, [field]: value },
    warnings: [...new Set([
      ...result.warnings.filter(warning => warning !== `Missing ${NAMES[field]}`),
      `Verify ${NAMES[field]}: enhanced scan ${result.fields[field] ? 'disagrees' : 'found a value'}`,
    ])],
  };
}

export function mergeOcrResults(original, resized) {
  const fields = { ...original.fields };
  const warnings = [];

  for (const field of REQUIRED) {
    const first = original.fields[field];
    const second = resized.fields[field];
    const firstWarnings = original.warnings.filter(warning =>
      warning === `Low-confidence ${NAMES[field]}` || warning === `Conflicting readings for ${NAMES[field]}` ||
      warning.startsWith(`Verify ${NAMES[field]}:`)
    );
    const secondWarnings = resized.warnings.filter(warning =>
      warning === `Low-confidence ${NAMES[field]}` || warning === `Conflicting readings for ${NAMES[field]}` ||
      warning.startsWith(`Verify ${NAMES[field]}:`)
    );

    if (!first && second) fields[field] = second;
    if (!first && !second) warnings.push(`Missing ${NAMES[field]}`);
    else if (first && second && first !== second) warnings.push(`Conflicting readings for ${NAMES[field]}`);
    else if (!first || !second) warnings.push(`Verify ${NAMES[field]}: only one scan read it`);
    warnings.push(...firstWarnings, ...secondWarnings);
  }

  const balanceWarning = 'Freight, advance and balance do not match';
  if (original.warnings.includes(balanceWarning) || resized.warnings.includes(balanceWarning)) {
    warnings.push(balanceWarning);
  }
  return { fields, warnings: [...new Set(warnings)] };
}

function focusTargets(data, result) {
  const lines = (data.lines || []).filter(line => line?.text?.trim());
  return ['from', 'to', 'vehicleNumber'].flatMap(field => {
    if (result.fields[field] && !result.warnings.includes(`Low-confidence ${NAMES[field]}`)) return [];
    const label = lines.find(line => LABELS[field].test(line.text));
    const value = label && rightOfLabel(label, lines);
    return value?.bbox ? [{ field, bbox: value.bbox }] : [];
  });
}

export function findTotalRowCrop(data) {
  const lines = (data.lines || []).filter(line => line?.text?.trim() && line.bbox);
  const article = lines.find(line => /\barticl/i.test(line.text));
  const weight = lines.find(line => /\bweigh/i.test(line.text) && article &&
    line.bbox.x0 > article.bbox.x0 &&
    Math.abs(line.bbox.y0 - article.bbox.y0) < (article.bbox.y1 - article.bbox.y0) * 2);
  if (!article || !weight) return null;
  const height = article.bbox.y1 - article.bbox.y0;
  if (height <= 0) return null;
  const columnGap = weight.bbox.x0 - article.bbox.x0;
  const dateHeader = lines.find(line => /\bconsignm/i.test(line.text) &&
    line.bbox.x0 < article.bbox.x0 &&
    line.bbox.x0 > article.bbox.x0 - columnGap * 2.5 &&
    Math.abs(line.bbox.y0 - article.bbox.y0) < height * 3);
  const footer = lines.find(line => /\bthc\s*\/\s*manifest\s+created\b/i.test(line.text) &&
    line.bbox.y0 > article.bbox.y1);
  if (!dateHeader || !footer) return null;
  const crop = {
    x0: Math.ceil(dateHeader.bbox.x0 - height * 0.9),
    x1: Math.ceil(weight.bbox.x1 + height * 0.15),
    y0: Math.floor(footer.bbox.y0 - height * 3),
    y1: Math.ceil(footer.bbox.y0 - height * 1.35),
  };
  return crop.y0 > article.bbox.y1 ? crop : null;
}

async function cropForOcr(file, bbox, targetWidth) {
  const bitmap = await createImageBitmap(file);
  try {
    const left = Math.max(0, bbox.x0);
    const top = Math.max(0, bbox.y0);
    const right = Math.min(bitmap.width, bbox.x1);
    const bottom = Math.min(bitmap.height, bbox.y1);
    const width = right - left;
    const cropHeight = bottom - top;
    if (width <= 0 || cropHeight <= 0) throw new Error('Invalid OCR crop');
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = Math.max(1, Math.round(cropHeight * canvas.width / width));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Unable to prepare image');
    context.drawImage(bitmap, left, top, width, cropHeight, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Unable to prepare OCR crop')), 'image/png'
    ));
  } finally {
    bitmap.close();
  }
}

function focusedValueCrop(bbox) {
  const height = Math.max(1, bbox.y1 - bbox.y0);
  return {
    x0: Math.floor(bbox.x0 - height * 0.9),
    y0: Math.floor(bbox.y0 - height * 0.45),
    x1: Math.ceil(bbox.x1 + height * 1.35),
    y1: Math.ceil(bbox.y1 + height * 0.15),
  };
}

async function resizeForOcr(file) {
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width <= 2500) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 2500;
    canvas.height = Math.max(1, Math.round(bitmap.height * canvas.width / bitmap.width));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Unable to prepare image');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(
      blob => blob ? resolve(blob) : reject(new Error('Unable to resize image')),
      'image/png'
    ));
  } finally {
    bitmap.close();
  }
}

export async function scanImage(file, onProgress) {
  let resized = null;
  let resizeError = '';
  try {
    resized = await resizeForOcr(file);
  } catch (error) {
    resizeError = `Image enhancement unavailable: ${error.message}`;
  }
  let pass = 0;
  let reportPageProgress = true;
  const passes = resized ? 2 : 1;
  const worker = await createWorker('eng', 1, {
    logger: message => {
      if (reportPageProgress && message.status === 'recognizing text' && onProgress) {
        onProgress(Math.round((pass + message.progress) * 80 / passes));
      }
    },
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '11' });
    const { data } = await worker.recognize(file);
    const original = parseOcrData(data);
    let result = original;
    let text = data.text;
    if (resizeError) result = { ...result, warnings: [...result.warnings, resizeError] };
    if (resized) {
      pass = 1;
      try {
        const enhanced = await worker.recognize(resized);
        result = mergeOcrResults(original, parseOcrData(enhanced.data));
        text = `Original image:\n${data.text}\nResized image:\n${enhanced.data.text}`;
      } catch (error) {
        result = { ...result, warnings: [...result.warnings, `Resized scan failed: ${error.message}`] };
      }
    }
    reportPageProgress = false;
    const targets = focusTargets(data, original);
    const totalCrop = (!result.fields.articles || !result.fields.weight) && findTotalRowCrop(data);
    const steps = targets.length + (totalCrop ? 1 : 0);
    if (steps) await worker.setParameters({ tessedit_pageseg_mode: '7' });
    for (const [index, target] of targets.entries()) {
      try {
        const crop = await cropForOcr(file, focusedValueCrop(target.bbox), 900);
        const focused = await worker.recognize(crop);
        text += `\nEnhanced ${NAMES[target.field]}:\n${focused.data.text}`;
        result = mergeFocusedResult(result, target.field, focused.data.text);
      } catch (error) {
        result = { ...result, warnings: [...result.warnings, `Enhanced ${NAMES[target.field]} scan failed: ${error.message}`] };
      }
      onProgress?.(80 + Math.round((index + 1) * 20 / steps));
    }
    if (totalCrop) {
      try {
        const crop = await cropForOcr(file, totalCrop, Math.min(1800, (totalCrop.x1 - totalCrop.x0) * 5));
        const focused = await worker.recognize(crop);
        text += `\nEnhanced total row:\n${focused.data.text}`;
        const totals = totalCandidates(focused.data.lines || [], focused.data.words || []);
        for (const field of ['articles', 'weight']) {
          if (totals[field] && !result.fields[field]) {
            result = mergeFocusedResult(result, field, totals[field].value);
          } else if (totals[field] && result.fields[field] !== totals[field].value) {
            result.warnings = [...new Set([...result.warnings, `Conflicting readings for ${NAMES[field]}`])];
          }
        }
      } catch (error) {
        result = { ...result, warnings: [...result.warnings, `Enhanced totals scan failed: ${error.message}`] };
      }
    }
    onProgress?.(100);
    return { text, ...result };
  } finally {
    await worker.terminate();
  }
}
