import crypto from 'node:crypto';
import { BOOKING_STATUS, PAYMENT_STATUS } from './constants.js';
import { AppError } from './errors.js';

export function validatePositiveIntegerPkr(amount, label = 'Amount') {
  const num = Number(amount);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num <= 0) {
    throw new AppError(`${label} must be a positive whole PKR integer.`, 400, 'INVALID_AMOUNT');
  }
  if (num > 500000) {
    throw new AppError(`${label} cannot exceed PKR 500,000 in a single operation.`, 400, 'AMOUNT_LIMIT_EXCEEDED');
  }
  return num;
}

export function buildPaymentPayloadFingerprint({ bookingId, customerId, amountPkr, method = 'Sahulat Wallet' }) {
  const raw = JSON.stringify({
    bookingId: String(bookingId),
    customerId: String(customerId),
    amountPkr: Number(amountPkr),
    method: String(method),
  });
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function assertBookingPayable(booking, customerId) {
  if (!booking) {
    throw new AppError('Booking not found.', 404, 'BOOKING_NOT_FOUND');
  }
  if (String(booking.customerId) !== String(customerId)) {
    throw new AppError('Only the booking owner can pay for this booking.', 403, 'FORBIDDEN');
  }
  if (booking.status === BOOKING_STATUS.CANCELLED) {
    throw new AppError('Cannot pay for a cancelled booking.', 409, 'BOOKING_CANCELLED');
  }
  if (booking.paymentStatus === PAYMENT_STATUS.PAID) {
    throw new AppError('This booking has already been paid.', 409, 'ALREADY_PAID');
  }
}

export function assertSufficientBalance(balancePkr, requiredPkr) {
  if (Number(balancePkr) < Number(requiredPkr)) {
    throw new AppError(
      `Insufficient Sahulat Wallet balance. Required: PKR ${requiredPkr}, Available: PKR ${balancePkr}.`,
      400,
      'INSUFFICIENT_BALANCE'
    );
  }
}
