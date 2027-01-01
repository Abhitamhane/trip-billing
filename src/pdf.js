import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import {
  BILL_HEADER, BILLING_ADDRESS, BUSINESS_ADDRESS, BUSINESS_EMAIL, BUSINESS_MOBILE,
} from './config.js';
import { amountInWords } from './export.js';

// Column widths in mm, measured from the reference invoice.
const COLUMNS = [
  ['Booking Date', 22], ['Vehicle Number', 21.7], ['THC Number', 23.4], ['From - To', 40.2],
  ['Weight', 14.5], ['Articles', 11.7], ['Total Freight', 18.7], ['Advance LF', 15.4], ['Balance LF', 16.4],
];
// Centres the table on a Letter page (215.9 mm wide).
const MARGIN = (215.9 - COLUMNS.reduce((total, [, width]) => total + width, 0)) / 2;
const LIGHT = 242;
const DARK = 87;
const BORDER = 68;

const columnX = index => COLUMNS.slice(0, index).reduce((x, [, width]) => x + width, MARGIN);
const TABLE_WIDTH = columnX(COLUMNS.length) - MARGIN;
const sum = (trips, field) => Number(trips.reduce((total, trip) => total + (Number(trip[field]) || 0), 0).toFixed(2));
const blankIfZero = value => (Number(value) ? String(value) : '');

function box(doc, x, y, width, height, lines = [], { size = 8, align = 'center' } = {}) {
  doc.setFillColor(LIGHT).setDrawColor(BORDER).setLineWidth(0.25).rect(x, y, width, height, 'FD');
  doc.setFont('helvetica', 'bold').setFontSize(size).setTextColor(34);
  const lineHeight = size * 0.41;
  const textX = align === 'left' ? x + 0.8 : x + width / 2;
  [lines].flat().forEach((line, index, all) => {
    const textY = y + height / 2 + (index - (all.length - 1) / 2) * lineHeight;
    doc.text(line, textX, textY, { align, baseline: 'middle' });
  });
}

export function buildBillPdf(trips, { billDate = '', customer = '' } = {}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  box(doc, MARGIN, 15.2, TABLE_WIDTH, 8, BILL_HEADER, { size: 13 });
  [`Address: ${BUSINESS_ADDRESS}`, `Mobile No: ${BUSINESS_MOBILE}`, `E-Mail: ${BUSINESS_EMAIL}`]
    .forEach((text, index) => {
      const [x, width] = [[0, 67], [67, 54.7], [121.7, TABLE_WIDTH - 121.7]][index];
      box(doc, MARGIN + x, 23.2, width, 4.6, text, { size: 7.5 });
    });
  box(doc, MARGIN, 27.8, TABLE_WIDTH, 6.3, 'INVOICE', { size: 12 });

  box(doc, MARGIN, 36.7, 67, 5.3, `Bill Date: ${billDate}`, { align: 'left' });
  doc.setFontSize(8);
  const customerLines = doc.splitTextToSize(`Customer Name: ${customer}`, 65);
  const customerHeight = Math.max(5.3, customerLines.length * 3.3 + 1.5);
  box(doc, MARGIN, 42, 67, customerHeight, customerLines, { align: 'left' });
  const billing = [`Billing Address: ${BILLING_ADDRESS[0]}`, ...BILLING_ADDRESS.slice(1)];
  box(doc, columnX(6) - 11.7, 36.7, TABLE_WIDTH - (columnX(6) - 11.7 - MARGIN), 10.6, billing, { size: 7 });

  autoTable(doc, {
    startY: Math.max(49.8, 42 + customerHeight + 2.5),
    margin: { left: MARGIN, right: MARGIN, top: 15.2, bottom: 27 },
    theme: 'grid',
    head: [COLUMNS.map(([title]) => title)],
    body: trips.map(trip => [
      trip.bookingDate, trip.vehicleNumber, trip.thcNumber,
      trip.from || trip.to ? `${trip.from} To ${trip.to}` : '',
      trip.weight, trip.articles, trip.freight, blankIfZero(trip.advance), trip.balance,
    ].map(value => String(value ?? ''))),
    styles: {
      font: 'helvetica', fontStyle: 'bold', fontSize: 7.5, halign: 'center', valign: 'middle',
      fillColor: LIGHT, textColor: 51, lineColor: BORDER, lineWidth: 0.25, minCellHeight: 5,
      cellPadding: { top: 0.8, bottom: 0.8, left: 0.3, right: 0.3 },
    },
    headStyles: {
      fillColor: DARK, textColor: 255, lineColor: 255, lineWidth: 0.4, minCellHeight: 7.2,
      cellPadding: { top: 0.3, bottom: 0.3, left: 0.3, right: 0.3 },
    },
    columnStyles: Object.fromEntries(COLUMNS.map(([, width], index) => [index, { cellWidth: width }])),
  });

  const total = { freight: sum(trips, 'freight'), advance: sum(trips, 'advance'), balance: sum(trips, 'balance') };
  const wordsWidth = columnX(3) - MARGIN;
  doc.setFont('helvetica', 'bold').setFontSize(8);
  const words = doc.splitTextToSize(`Amount In Words: ${amountInWords(total.balance)}`, wordsWidth - 2);
  const rowHeight = Math.max(5.1, words.length * 3.3 + 1.2);

  // Keep the totals and the signature together on one page.
  let y = doc.lastAutoTable.finalY + 4.9;
  if (y + rowHeight + 17 > pageHeight - 20) {
    doc.addPage();
    y = 15.2;
  }
  box(doc, MARGIN, y, wordsWidth, rowHeight, words);
  box(doc, columnX(3), y, COLUMNS[3][1], rowHeight, 'Total');
  box(doc, columnX(4), y, columnX(6) - columnX(4), rowHeight);
  [String(total.freight), blankIfZero(total.advance), String(total.balance)].forEach((value, index) => {
    box(doc, columnX(6 + index), y, COLUMNS[6 + index][1], rowHeight, value);
  });

  const signatureY = y + rowHeight + 4.9;
  const signatureWidth = TABLE_WIDTH - (columnX(6) - MARGIN);
  box(doc, columnX(6), signatureY, signatureWidth, 7.2);
  box(doc, columnX(6), signatureY + 7.2, signatureWidth, 4.9, BILL_HEADER);

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(0);
    doc.text(`Page ${page} of ${pages}`, pageWidth / 2, 264.5, { align: 'center' });
  }

  return doc;
}
