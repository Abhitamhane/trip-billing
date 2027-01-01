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
