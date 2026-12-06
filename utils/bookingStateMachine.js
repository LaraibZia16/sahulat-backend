import { BOOKING_STATUS, ROLES } from './constants.js';
import { AppError } from './errors.js';

export const NORMAL_TRANSITIONS = Object.freeze({
  [BOOKING_STATUS.REQUESTED]: [BOOKING_STATUS.ACCEPTED],
  [BOOKING_STATUS.ACCEPTED]: [BOOKING_STATUS.ON_THE_WAY],
  [BOOKING_STATUS.ON_THE_WAY]: [BOOKING_STATUS.IN_PROGRESS],
  [BOOKING_STATUS.IN_PROGRESS]: [BOOKING_STATUS.COMPLETED],
  [BOOKING_STATUS.COMPLETED]: [],
  [BOOKING_STATUS.CANCELLED]: [],
});

export const TERMINAL_STATUSES = Object.freeze([
  BOOKING_STATUS.COMPLETED,
  BOOKING_STATUS.CANCELLED,
]);

export function formatTrackingNumber(sequenceNumber, year = 2026) {
  const padded = String(sequenceNumber).padStart(4, '0');
  return `SH-${year}-${padded}`;
}

/**
 * Computes cancellation fee per sahulat_policies_faq.md:
 * - Free cancellation up to 2 hours before scheduled slot.
 * - Late cancellation (< 2 hours before slot): PKR 200 for Home Services, 0 for Health/Education/other.
 */
export function computeCancellationFeePkr(booking, now = new Date()) {
  if (!booking) return 0;
  const scheduledTime = new Date(booking.scheduledAt || booking.scheduledFor);
  if (Number.isNaN(scheduledTime.getTime())) return 0;
  const msUntilSlot = scheduledTime.getTime() - now.getTime();
  const twoHoursMs = 2 * 60 * 60 * 1000;
  if (msUntilSlot >= twoHoursMs) {
    return 0;
  }
  return booking.category === 'Home Services' ? 200 : 0;
}

/**
 * Evaluates and authorizes a booking status transition without mutating input.
 * Returns { previousStatus, newStatus, historyEntry, cancellationFeePkr }.
 */
export function evaluateBookingTransition({
  booking,
  nextStatus,
  actorId,
  actorRole,
  providerVerified = false,
  reason = '',
  now = new Date(),
}) {
  if (!booking) {
    throw new AppError('Booking not found.', 404, 'BOOKING_NOT_FOUND');
  }
  if (!Object.values(BOOKING_STATUS).includes(nextStatus)) {
    throw new AppError(`Invalid target booking status: ${nextStatus}`, 400, 'INVALID_STATUS');
  }

  const currentStatus = booking.status;
  if (TERMINAL_STATUSES.includes(currentStatus)) {
    throw new AppError(
      `Cannot transition booking from terminal status "${currentStatus}".`,
      409,
      'TERMINAL_STATUS'
    );
  }

  if (currentStatus === nextStatus) {
    throw new AppError(
      `Booking is already in status "${currentStatus}".`,
      409,
      'DUPLICATE_TRANSITION'
    );
  }

  const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
  let cancellationFeePkr = 0;

  if (nextStatus === BOOKING_STATUS.CANCELLED) {
    if (actorRole === ROLES.CUSTOMER) {
      if (String(booking.customerId) !== String(actorId)) {
        throw new AppError('You do not own this booking.', 403, 'FORBIDDEN');
      }
      if (![BOOKING_STATUS.REQUESTED, BOOKING_STATUS.ACCEPTED].includes(currentStatus)) {
        throw new AppError(
          'Customers can only cancel Requested or Accepted bookings.',
          409,
          'INVALID_TRANSITION'
        );
      }
      cancellationFeePkr = computeCancellationFeePkr(booking, now);
    } else if (actorRole === ROLES.PROVIDER) {
      if (String(booking.providerUserId || booking.providerId) !== String(actorId)) {
        throw new AppError('Booking is not assigned to this provider.', 403, 'FORBIDDEN');
      }
      if (!providerVerified) {
        throw new AppError('Only verified providers can update bookings.', 403, 'PROVIDER_NOT_VERIFIED');
      }
      if (currentStatus !== BOOKING_STATUS.REQUESTED) {
        throw new AppError(
          'Providers can only reject (cancel) Requested bookings.',
          409,
          'INVALID_TRANSITION'
        );
      }
      if (!trimmedReason) {
        throw new AppError('A rejection reason is required.', 400, 'REASON_REQUIRED');
      }
    } else if (actorRole === ROLES.ADMIN) {
      if (!trimmedReason) {
        throw new AppError('Admin cancellation requires an explicit audit reason.', 400, 'REASON_REQUIRED');
      }
    } else {
      throw new AppError('Unauthorized role for booking transition.', 403, 'FORBIDDEN');
    }
  } else {
    // Normal forward workflow transition
    const allowedNext = NORMAL_TRANSITIONS[currentStatus] || [];
    if (!allowedNext.includes(nextStatus)) {
      throw new AppError(
        `Illegal booking transition: ${currentStatus} -> ${nextStatus}. Allowed next: ${allowedNext.join(', ') || 'none'}.`,
        409,
        'INVALID_TRANSITION'
      );
    }

    if (actorRole === ROLES.PROVIDER) {
      if (String(booking.providerUserId || booking.providerId) !== String(actorId)) {
        throw new AppError('Booking is not assigned to this provider.', 403, 'FORBIDDEN');
      }
      if (!providerVerified) {
        throw new AppError('Only verified providers can accept or advance bookings.', 403, 'PROVIDER_NOT_VERIFIED');
      }
    } else if (actorRole === ROLES.ADMIN) {
      if (!trimmedReason) {
        throw new AppError('Admin status intervention requires an explicit audit reason.', 400, 'REASON_REQUIRED');
      }
    } else {
      throw new AppError('Customers cannot advance service execution statuses.', 403, 'FORBIDDEN');
    }
  }

  const historyEntry = {
    previousStatus: currentStatus,
    newStatus: nextStatus,
    actorId: String(actorId),
    actorRole,
    timestamp: now.toISOString(),
    reason: trimmedReason || undefined,
  };

  return {
    previousStatus: currentStatus,
    newStatus: nextStatus,
    historyEntry,
    cancellationFeePkr,
  };
}
