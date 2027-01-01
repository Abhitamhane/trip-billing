export function escapeCsv(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function tripToCsv(trip) {
  return [
    trip.bookingDate,
    trip.vehicleNumber,
    trip.thcNumber,
    trip.from,
    trip.to,
    `${trip.from} to ${trip.to}`,
    trip.weight,
    trip.articles,
    trip.freight,
    trip.advance,
    trip.balance,
  ].join(',');
}

function ones(n) {
  const words = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  return words[n];
}

function tens(n) {
  const words = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  return n < 20 ? ones(n) : `${words[Math.floor(n / 10)]}${n % 10 ? ` ${ones(n % 10)}` : ''}`;
}

function belowHundred(n) {
  if (n < 20) return ones(n);
  if (n < 100) return tens(n);
  return `${ones(Math.floor(n / 100))} Hundred${n % 100 ? ` ${belowHundred(n % 100)}` : ''}`;
}

export function amountInWords(amount) {
  let n = Math.max(0, Math.round(Number(amount) || 0));
  if (!n) return 'Zero Rupees';
  const parts = [];
  const crores = Math.floor(n / 10000000); n %= 10000000;
  const lakhs = Math.floor(n / 100000); n %= 100000;
  const thousands = Math.floor(n / 1000); n %= 1000;
  if (crores) parts.push(`${belowHundred(crores)} Crore`);
  if (lakhs) parts.push(`${belowHundred(lakhs)} Lakh`);
  if (thousands) parts.push(`${belowHundred(thousands)} Thousand`);
  if (n) parts.push(belowHundred(n));
  return `${parts.join(' ')} Rupees`;
}

export function buildBillCsv(trips) {
  const header = 'Booking Date,Vehicle Number,THC Number,Column1 (From),Column2 (To),From - To,Weight,Articles,Total Freight,Advance LF,Balance LF';
  return [header, ...trips.map(tripToCsv).map(row => row.split(',').map(escapeCsv).join(','))].join('\n');
}
