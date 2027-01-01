export const BILL_HEADER = 'Homaji Rambhau Tamhane';
export const BUSINESS_ADDRESS = 'Ramdas Nagar, Chikhali, Pune - 411 062';
export const BUSINESS_MOBILE = '+91 99757 18080';
export const BUSINESS_EMAIL = 'atamhane74@gmail.com';
// One entry per printed line.
export const BILLING_ADDRESS = [
  'Option Transport Pvt Ltd',
  '118, Hubtown Solaris, Near Andheri Flyover,',
  'N.S.Phadke Road,Andheri (East), Mumbai - 400069.',
];
export const DEFAULT_CUSTOMER = 'M/S OPTION LOGISTICS';
// Used when no vehicle number can be read from a slip.
export const DEFAULT_VEHICLE = 'MH14JL9364';

export const EMPTY_TRIP = {
  bookingDate: '',
  vehicleNumber: '',
  thcNumber: '',
  from: '',
  to: '',
  weight: '',
  articles: '',
  freight: '',
  advance: '0',
  balance: '',
};

// No advance is ever paid, so the balance is always the full freight.
export const settleTrip = trip => ({ ...trip, advance: '0', balance: trip.freight || '' });

const thcKey = value => String(value || '').replace(/[^a-z0-9]/gi, '').toUpperCase();

export const hasThcNumber = (trips, thcNumber) =>
  Boolean(thcKey(thcNumber)) && trips.some(trip => thcKey(trip.thcNumber) === thcKey(thcNumber));

/** Read slips whose THC number is in the register or on an earlier slip still in the list. */
export function duplicateSlips(items, trips) {
  const seen = [...trips];
  return new Set(items.filter(item => {
    if (item.status !== 'Duplicate' && item.status !== 'Needs review') return false;
    if (hasThcNumber(seen, item.fields?.thcNumber)) return true;
    seen.push(item.fields || {});
    return false;
  }));
}

export const duplicateMessage = thcNumber =>
  `THC Number ${thcNumber} is already in the billing register, so it was not added.`;

/** Why an edit of `original` cannot be saved, or '' if it can. */
export function editError(trips, original, draft) {
  if (!draft.thcNumber && !draft.vehicleNumber) return 'Enter at least a THC Number or Vehicle Number.';
  if (hasThcNumber(trips.filter(trip => trip !== original), draft.thcNumber)) {
    return `THC Number ${draft.thcNumber} is already in the billing register, so the change was not saved.`;
  }
  return '';
}

// Dates are DD-MM-YYYY; trips without one go last.
const dateKey = date => date ? date.split('-').reverse().join('-') : '9999';

export const sortTrips = trips => [...trips].sort((a, b) =>
  dateKey(a.bookingDate).localeCompare(dateKey(b.bookingDate)) ||
  String(a.thcNumber || '').localeCompare(String(b.thcNumber || ''), 'en', { numeric: true }));
