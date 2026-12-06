import { BOOKING_STATUS, ROLES } from '../utils/constants.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import {
  createBookingRecord,
  enrichBookingDetails,
  enrichBookingsList,
  getBookingById,
  getBookingByTrackingNumber,
  getProviderProfileByUserId,
  listBookingsForUser,
  transitionBookingAtomic,
} from '../services/dataStore.js';
import {
  emitBookingUpdateToRoom,
  persistAndEmitNotification,
} from '../services/notificationService.js';

async function assertBookingAccess(booking, user) {
  if (!booking) {
    throw new AppError('Booking not found.', 404, 'BOOKING_NOT_FOUND');
  }
  if (user.role === ROLES.ADMIN) return true;
  if (user.role === ROLES.CUSTOMER && String(booking.customerId) === String(user.id)) return true;
  if (user.role === ROLES.PROVIDER) {
    const profile = await getProviderProfileByUserId(user.id);
    if (
      String(booking.providerUserId) === String(user.id) ||
      (profile && String(booking.providerProfileId) === String(profile._id))
    ) {
      return true;
    }
  }
  throw new AppError('Access denied. You do not own this booking.', 403, 'FORBIDDEN');
}

export const createBooking = asyncHandler(async (req, res) => {
  const { serviceId, providerProfileId, area, address, scheduledAt, timeSlot, notes = '' } =
    req.body || {};

  if (!serviceId || !providerProfileId || !area || !address || !scheduledAt || !timeSlot) {
    throw new AppError(
      'serviceId, providerProfileId, area, address, scheduledAt, and timeSlot are required.',
      400,
      'MISSING_BOOKING_FIELDS'
    );
  }

  const parsedDate = new Date(scheduledAt);
  if (Number.isNaN(parsedDate.getTime())) {
    throw new AppError('Invalid scheduled date/time.', 400, 'INVALID_SCHEDULE_DATE');
  }

  const created = await createBookingRecord({
    customer: req.user,
    serviceId,
    providerProfileId,
    area,
    address,
    scheduledAt: parsedDate,
    timeSlot,
    notes,
  });

  if (created.providerUserId) {
    await persistAndEmitNotification({
      userId: created.providerUserId,
      type: 'BOOKING_CREATED',
      title: `New Job Request ${created.trackingNumber}`,
      message: `${created.customerName} requested ${created.serviceName} in ${created.area} (PKR ${created.quotedPricePkr}).`,
      relatedEntityId: String(created._id),
      relatedRoute: `/provider/dashboard`,
      socketEvent: 'booking:created',
      socketPayload: created,
    });
  }

  const booking = await enrichBookingDetails(created);
  res.status(201).json({ booking });
});

export const getBookings = asyncHandler(async (req, res) => {
  const { status = '', search = '', category = '', area = '' } = req.query;
  const rawBookings = await listBookingsForUser(req.user, { status, search, category, area });
  const bookings = await enrichBookingsList(rawBookings);
  res.json({ bookings });
});

export const getBookingDetail = asyncHandler(async (req, res) => {
  const rawBooking = await getBookingById(req.params.id);
  await assertBookingAccess(rawBooking, req.user);
  const booking = await enrichBookingDetails(rawBooking);
  res.json({ booking });
});

export const updateBookingStatus = asyncHandler(async (req, res) => {
  // Reject any attempt to tamper with immutable statusHistory through payload
  if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'statusHistory')) {
    throw new AppError(
      'statusHistory is append-only and immutable. It cannot be edited directly.',
      403,
      'IMMUTABLE_HISTORY'
    );
  }

  const { status: nextStatus, reason = '' } = req.body || {};
  if (!nextStatus) {
    throw new AppError('Target status is required.', 400, 'STATUS_REQUIRED');
  }

  const { booking: updated, transition } = await transitionBookingAtomic({
    bookingId: req.params.id,
    actor: req.user,
    nextStatus,
    reason,
  });

  const refundNote =
    transition?.refundAmountPkr > 0
      ? ` Rs. ${transition.refundAmountPkr.toLocaleString('en-PK')} has been refunded to Sahulat Wallet${
          transition.cancellationFeePkr > 0
            ? ` (after PKR ${transition.cancellationFeePkr} late cancellation fee)`
            : ''
        }.`
      : '';

  if (req.user.role === ROLES.PROVIDER || req.user.role === ROLES.ADMIN) {
    await persistAndEmitNotification({
      userId: updated.customerId,
      type: 'BOOKING_STATUS_CHANGED',
      title: `Booking ${updated.trackingNumber}: ${updated.status}`,
      message:
        updated.status === BOOKING_STATUS.CANCELLED
          ? `${updated.serviceName} (${updated.trackingNumber}) was cancelled${
              reason ? `: ${reason}.` : '.'
            }${refundNote}`
          : `${updated.providerName} updated your ${updated.serviceName} booking to "${updated.status}".`,
      relatedEntityId: String(updated._id),
      relatedRoute: `/bookings/${updated._id}`,
    });
  }
  if (req.user.role === ROLES.CUSTOMER) {
    if (updated.providerUserId) {
      await persistAndEmitNotification({
        userId: updated.providerUserId,
        type: 'BOOKING_STATUS_CHANGED',
        title: `Booking ${updated.trackingNumber} Cancelled`,
        message: `${updated.customerName} cancelled ${updated.serviceName} (${updated.trackingNumber}).`,
        relatedEntityId: String(updated._id),
        relatedRoute: `/provider/dashboard`,
      });
    }
    if (transition?.refundAmountPkr > 0) {
      await persistAndEmitNotification({
        userId: updated.customerId,
        type: 'WALLET_REFUND',
        title: `Wallet Refunded (${updated.trackingNumber})`,
        message: `Rs. ${transition.refundAmountPkr.toLocaleString('en-PK')} credited back to your Sahulat Wallet.`,
        relatedEntityId: String(updated._id),
        relatedRoute: `/wallet`,
      });
    }
  }

  emitBookingUpdateToRoom(updated);
  const booking = await enrichBookingDetails(updated);

  res.json({
    booking,
    transition,
  });
});

export const rejectHistoryMutation = asyncHandler(async (_req, _res) => {
  throw new AppError(
    'Booking statusHistory is strictly append-only and immutable for all roles including Admin.',
    403,
    'IMMUTABLE_HISTORY'
  );
});

export const getPublicTrackingInfo = asyncHandler(async (req, res) => {
  const { trackingNumber } = req.params;
  const booking = await getBookingByTrackingNumber(trackingNumber);
  if (!booking) {
    throw new AppError(`Tracking number "${trackingNumber}" not found.`, 404, 'BOOKING_NOT_FOUND');
  }

  // Limited non-PII public view for QR receipt scanning (omits address, notes, phone, customer/provider IDs)
  res.json({
    trackingNumber: booking.trackingNumber,
    serviceName: booking.serviceName,
    category: booking.category,
    area: booking.area,
    status: booking.status,
    paymentStatus: booking.paymentStatus,
    timeSlot: booking.timeSlot,
    scheduledAt: booking.scheduledAt,
    timeline: (booking.statusHistory || []).map((entry) => ({
      previousStatus: entry.previousStatus,
      newStatus: entry.newStatus,
      timestamp: entry.timestamp,
    })),
  });
});
