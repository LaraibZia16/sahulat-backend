export const ROLES = Object.freeze({
  CUSTOMER: 'Customer',
  PROVIDER: 'Provider',
  ADMIN: 'Admin',
});

export const PROVIDER_STATUS = Object.freeze({
  PENDING: 'Pending',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
});

export const BOOKING_STATUS = Object.freeze({
  REQUESTED: 'Requested',
  ACCEPTED: 'Accepted',
  ON_THE_WAY: 'On the way',
  IN_PROGRESS: 'In Progress',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
});

export const PAYMENT_STATUS = Object.freeze({
  UNPAID: 'Unpaid',
  PAID: 'Paid',
  REFUNDED: 'Refunded',
});

export const SERVICE_CATEGORIES = [
  'Home Services',
  'Health',
  'Bills & Top-ups',
  'Education',
];

export const KARACHI_AREAS = [
  'Clifton',
  'DHA',
  'FB Area',
  'Gulistan-e-Johar',
  'Gulshan-e-Iqbal',
  'Korangi',
  'Lyari',
  'Malir',
  'Nazimabad',
  'North Nazimabad',
  'PECHS',
  'Saddar',
];

export const KARACHI_TIMEZONE = 'Asia/Karachi';

export const STANDARD_TIME_SLOTS = [
  '10:00 AM - 12:00 PM',
  '12:00 PM - 02:00 PM',
  '02:00 PM - 04:00 PM',
  '04:00 PM - 06:00 PM',
  '06:00 PM - 08:00 PM',
];
