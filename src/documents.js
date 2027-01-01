// Invoices and estimates / quotations: their data, totals and browser storage.
import { BILLING_ADDRESS, DEFAULT_CUSTOMER } from './config.js';

export const DOC_TYPES = {
  invoice: { title: 'Invoice', prefix: 'INV', headings: ['Invoice'], storageKey: 'trip-billing-invoices-v1' },
  estimate: { title: 'Estimate / Quotation', prefix: 'QT', headings: ['Quotation', 'Estimate'], storageKey: 'trip-billing-estimates-v1' },
};
const GSTIN_KEY = 'trip-billing-gstin';

export const EMPTY_LINE = { date: '', vehicleNumber: '', from: '', to: '', weight: '', freight: '' };

export function nextNumber(prefix, documents) {
  const highest = Math.max(0, ...documents.map(({ number }) => Number(String(number).match(/\d+$/)?.[0]) || 0));
  return `${prefix}-${String(highest + 1).padStart(3, '0')}`;
}

export function newDocument(type, documents, { date = '', sellerGstin = '' } = {}) {
  const { prefix, headings } = DOC_TYPES[type];
  const isInvoice = type === 'invoice';
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    number: nextNumber(prefix, documents),
    heading: headings[0],
    date,
    validUntil: '',
    customerName: isInvoice ? DEFAULT_CUSTOMER : '',
    customerAddress: isInvoice ? BILLING_ADDRESS.join('\n') : '',
    customerGstin: '',
    sellerGstin,
    gstRate: '',
    notes: '',
    lines: [{ ...EMPTY_LINE }],
  };
}

export const usedLines = lines => lines.filter(line => Object.values(line).some(value => String(value).trim()));

const round = value => Math.round(value * 100) / 100;

/** The total is rounded to whole rupees, as the amount in words has no paise. */
export function documentTotals({ lines, gstRate }) {
  const subtotal = round(lines.reduce((sum, line) => sum + (Number(line.freight) || 0), 0));
  const tax = round(subtotal * (Number(gstRate) || 0) / 100);
  const total = Math.round(subtotal + tax);
  return { subtotal, tax, roundOff: round(total - subtotal - tax), total };
}

/** Why a document cannot be saved, or '' if it can. */
export function documentError(draft, documents) {
  const number = draft.number.trim().toUpperCase();
  if (!number) return 'Enter a number.';
  if (documents.some(other => other.id !== draft.id && other.number.trim().toUpperCase() === number)) {
    return `Number ${draft.number} is already used.`;
  }
  if (!draft.customerName.trim()) return 'Enter the customer name.';
  const lines = usedLines(draft.lines);
  if (!lines.length) return 'Add at least one line.';
  if (lines.some(line => !(Number(line.freight) > 0))) return 'Enter the freight for every line.';
  const rate = Number(draft.gstRate || 0);
  if (!(rate >= 0 && rate <= 100)) return 'GST % must be between 0 and 100.';
  return '';
}

/** Saved documents, newest first. Throws if the stored data is damaged, so it is not overwritten. */
export function loadDocuments(type) {
  const data = JSON.parse(localStorage.getItem(DOC_TYPES[type].storageKey) || '[]');
  if (!Array.isArray(data)) throw new Error('Saved data is damaged.');
  return data;
}

export function storeDocuments(type, documents) {
  localStorage.setItem(DOC_TYPES[type].storageKey, JSON.stringify(documents));
}

export const loadGstin = () => localStorage.getItem(GSTIN_KEY) || '';
export const storeGstin = gstin => localStorage.setItem(GSTIN_KEY, gstin);
