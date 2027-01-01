import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import { BILL_HEADER, BUSINESS_ADDRESS, BUSINESS_EMAIL, BUSINESS_MOBILE } from './config.js';
import { documentTotals, usedLines } from './documents.js';
import { amountInWords } from './export.js';

const MARGIN = 12;
const DARK = 87;

const showDate = date => date.split('-').reverse().join('-');
// The built-in PDF fonts have no rupee sign, so amounts are headed "Rs.".
const money = value => value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function buildDocumentPdf(data) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const width = pageWidth - 2 * MARGIN;
  const right = pageWidth - MARGIN;
  let y = 18;

  const ensureRoom = height => {
    if (y + height <= pageHeight - 18) return;
    doc.addPage();
    y = 18;
  };
  const write = (text, { x = MARGIN, size = 9, bold = false, align = 'left', maxWidth = width } = {}) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size);
    for (const line of doc.splitTextToSize(text, maxWidth)) {
      ensureRoom(size * 0.45);
      doc.text(line, x, y, { align });
      y += size * 0.45;
    }
  };
  const centre = { x: pageWidth / 2, align: 'center' };

  write(BILL_HEADER, { ...centre, size: 16, bold: true });
  write(BUSINESS_ADDRESS, centre);
  write(`Mobile: ${BUSINESS_MOBILE}   E-Mail: ${BUSINESS_EMAIL}`, centre);
  if (data.sellerGstin) write(`GSTIN: ${data.sellerGstin}`, { ...centre, bold: true });

  y += 1;
  doc.setFillColor(DARK).rect(MARGIN, y, width, 7, 'F');
  doc.setTextColor(255).setFont('helvetica', 'bold').setFontSize(12)
    .text(data.heading.toUpperCase(), pageWidth / 2, y + 3.5, { align: 'center', baseline: 'middle' });
  doc.setTextColor(0);
  y += 13;

  const top = y;
  const half = width * 0.6;
  write('To', { size: 8 });
  write(data.customerName, { bold: true, size: 10, maxWidth: half });
  if (data.customerAddress) write(data.customerAddress, { maxWidth: half });
  if (data.customerGstin) write(`GSTIN: ${data.customerGstin}`, { maxWidth: half });
  const customerEnd = y;

  y = top;
  const details = [
    `${data.heading} No: ${data.number}`,
    data.date && `Date: ${showDate(data.date)}`,
    data.validUntil && `Valid until: ${showDate(data.validUntil)}`,
  ].filter(Boolean);
  details.forEach(text => write(text, { x: right, align: 'right', bold: true, maxWidth: width - half }));
  y = Math.max(customerEnd, y) + 2;

  const tableStyles = { font: 'helvetica', fontSize: 8.5, lineColor: 150, lineWidth: 0.2, textColor: 20, valign: 'middle' };
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: 18 },
    theme: 'grid',
    head: [['Sr', 'Date', 'Vehicle Number', 'From', 'To', 'Weight', 'Freight (Rs.)']],
    body: usedLines(data.lines).map((line, index) => [
      index + 1, showDate(line.date), line.vehicleNumber, line.from, line.to, line.weight,
      money(Number(line.freight) || 0),
    ].map(String)),
    styles: tableStyles,
    headStyles: { fillColor: DARK, textColor: 255 },
    columnStyles: { 0: { cellWidth: 9 }, 1: { cellWidth: 22 }, 2: { cellWidth: 30 }, 5: { cellWidth: 18, halign: 'right' }, 6: { cellWidth: 28, halign: 'right' } },
  });

  const { subtotal, tax, roundOff, total } = documentTotals(data);
  const totals = [
    (tax || roundOff) && ['Subtotal', money(subtotal)],
    tax && [`GST ${Number(data.gstRate)}%`, money(tax)],
    roundOff && ['Round off', money(roundOff)],
    ['Total (Rs.)', money(total)],
  ].filter(Boolean);
  autoTable(doc, {
    startY: doc.lastAutoTable.finalY,
    margin: { left: right - 70, right: MARGIN, bottom: 18 },
    pageBreak: 'avoid',
    theme: 'grid',
    body: totals,
    styles: { ...tableStyles, fontStyle: 'bold', halign: 'right' },
    columnStyles: { 0: { cellWidth: 42 }, 1: { cellWidth: 28 } },
  });

  y = doc.lastAutoTable.finalY + 7;
  write(`Amount in words: ${amountInWords(total)} Only`, { bold: true });
  if (data.notes) {
    y += 3;
    write('Notes / Terms', { bold: true });
    write(data.notes);
  }

  y += 6;
  ensureRoom(22);
  write(`For ${BILL_HEADER}`, { x: right, align: 'right', bold: true });
  y += 14;
  write('Authorised Signatory', { x: right, align: 'right' });

  return doc;
}
