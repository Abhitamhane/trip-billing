import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import {
  BILL_HEADER, BILLING_ADDRESS, BUSINESS_ADDRESS, BUSINESS_EMAIL, BUSINESS_MOBILE,
} from './config.js';
import { amountInWords } from './export.js';

const COLUMNS = [
  'Booking Date', 'Vehicle Number', 'THC Number', 'From', 'To', 'From - To',
  'Weight', 'Articles', 'Total Freight', 'Advance LF', 'Balance LF',
];
const MARGIN = 10;

// The built-in PDF font has no rupee sign.
const money = value => `Rs. ${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const sum = (trips, field) => Number(trips.reduce((total, trip) => total + (Number(trip[field]) || 0), 0).toFixed(2));

export function buildBillPdf(trips, { billDate = '', customer = '' } = {}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();

  doc.setFont('helvetica', 'bold').setFontSize(18).text(BILL_HEADER, width / 2, 15, { align: 'center' });
  doc.setFont('helvetica', 'normal').setFontSize(10);
  doc.text(`Address: ${BUSINESS_ADDRESS}`, width / 2, 21, { align: 'center' });
  doc.text(`Mobile No: ${BUSINESS_MOBILE}   |   Email: ${BUSINESS_EMAIL}`, width / 2, 26, { align: 'center' });
  doc.setFont('helvetica', 'bold').setFontSize(12).text('INVOICE', width / 2, 34, { align: 'center' });
  doc.setFont('helvetica', 'normal').setFontSize(10);
  doc.text(`Bill Date: ${billDate}`, width - MARGIN, 42, { align: 'right' });
  // Leave room for the bill date beside a long billing address.
  const billing = doc.splitTextToSize(`Billing Address: ${BILLING_ADDRESS}`, width - MARGIN * 2 - 55);
  doc.text(billing, MARGIN, 42);
  const customerY = 42 + billing.length * 5 + 1;
  const customerLines = doc.splitTextToSize(`Customer Name: ${customer}`, width - MARGIN * 2);
  doc.text(customerLines, MARGIN, customerY);

  const total = { freight: sum(trips, 'freight'), advance: sum(trips, 'advance'), balance: sum(trips, 'balance') };
  autoTable(doc, {
    startY: customerY + customerLines.length * 5 + 1,
    margin: MARGIN,
    theme: 'grid',
    head: [COLUMNS],
    body: trips.map(trip => [
      trip.bookingDate, trip.vehicleNumber, trip.thcNumber, trip.from, trip.to,
      trip.from || trip.to ? `${trip.from} to ${trip.to}` : '',
      trip.weight, trip.articles, trip.freight, trip.advance, trip.balance,
    ].map(value => String(value ?? ''))),
    foot: [['Total', '', '', '', '', '', sum(trips, 'weight'), sum(trips, 'articles'), total.freight, total.advance, total.balance]],
    showFoot: 'lastPage',
    styles: { fontSize: 8, cellPadding: 1.5 },
    headStyles: { fillColor: [40, 40, 40] },
    footStyles: { fillColor: [235, 235, 235], textColor: 0 },
    columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 26 }, 2: { cellWidth: 29 } },
  });

  // Keep the summary and signature together on one page.
  let y = doc.lastAutoTable.finalY + 8;
  if (y + 36 > height - MARGIN) {
    doc.addPage();
    y = MARGIN + 5;
  }
  doc.setFontSize(10);
  [['Total Freight', total.freight], ['Total Advance', total.advance], ['Balance Payable', total.balance]]
    .forEach(([label, value], index) => {
      doc.text(`${label}:`, width - MARGIN - 70, y + index * 6);
      doc.text(money(value), width - MARGIN, y + index * 6, { align: 'right' });
    });
  doc.text(`Amount in Words: ${amountInWords(total.balance)} only`, MARGIN, y, { maxWidth: width - 100 });
  doc.line(width - MARGIN - 70, y + 30, width - MARGIN, y + 30);
  doc.text('Authorised Signature', width - MARGIN - 35, y + 35, { align: 'center' });

  return doc;
}
