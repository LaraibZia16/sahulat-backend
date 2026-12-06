import { ROLES } from '../utils/constants.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import {
  getBookingById,
  getOrCreateWallet,
  getPaymentByBookingId,
  getProviderProfileByUserId,
  payBookingWithWalletIdempotent,
  topUpWalletAtomic,
} from '../services/dataStore.js';
import { persistAndEmitNotification } from '../services/notificationService.js';

export const getMyWallet = asyncHandler(async (req, res) => {
  const data = await getOrCreateWallet(req.user.id);
  res.json(data);
});

export const topUpMyWallet = asyncHandler(async (req, res) => {
  const { amountPkr } = req.body || {};
  const result = await topUpWalletAtomic({
    userId: req.user.id,
    amountPkr,
  });
  res.status(201).json({
    ...result,
    message: `Simulated Sahulat Wallet topped up by PKR ${result.transaction.amountPkr}.`,
  });
});

export const payForBooking = asyncHandler(async (req, res) => {
  const { bookingId } = req.params;
  const idempotencyKey =
    req.headers['idempotency-key'] ||
    req.headers['x-idempotency-key'] ||
    req.body?.idempotencyKey;

  const result = await payBookingWithWalletIdempotent({
    bookingId,
    customerId: req.user.id,
    idempotencyKey,
  });

  if (!result.idempotentReplay && result.booking?.providerUserId) {
    await persistAndEmitNotification({
      userId: result.booking.providerUserId,
      type: 'PAYMENT_CONFIRMED',
      title: `Payment Received for ${result.booking.trackingNumber}`,
      message: `Customer completed simulated Sahulat Wallet payment of PKR ${result.payment.amountPkr}.`,
      relatedEntityId: String(result.booking._id),
      relatedRoute: '/provider/dashboard',
    });
  }

  res.status(result.idempotentReplay ? 200 : 201).json(result);
});

export const getBookingReceipt = asyncHandler(async (req, res) => {
  const { bookingId } = req.params;
  const booking = await getBookingById(bookingId);
  if (!booking) {
    throw new AppError('Booking not found.', 404, 'BOOKING_NOT_FOUND');
  }

  let allowed = false;
  if (req.user.role === ROLES.ADMIN) allowed = true;
  else if (String(booking.customerId) === String(req.user.id)) allowed = true;
  else if (req.user.role === ROLES.PROVIDER) {
    const profile = await getProviderProfileByUserId(req.user.id);
    if (
      String(booking.providerUserId) === String(req.user.id) ||
      (profile && String(booking.providerProfileId) === String(profile._id))
    ) {
      allowed = true;
    }
  }

  if (!allowed) {
    throw new AppError('You are not authorized to view this receipt.', 403, 'FORBIDDEN');
  }

  const payment = await getPaymentByBookingId(bookingId);
  if (!payment) {
    throw new AppError('No payment receipt found for this booking yet.', 404, 'RECEIPT_NOT_FOUND');
  }

  res.json({
    receipt: {
      receiptNumber: payment.receiptNumber,
      bookingId: String(booking._id),
      trackingNumber: booking.trackingNumber,
      serviceName: booking.serviceName,
      category: booking.category,
      area: booking.area,
      customerName: booking.customerName,
      providerName: booking.providerName,
      amountPkr: payment.amountPkr,
      method: payment.method,
      status: payment.status,
      isSimulated: payment.isSimulated,
      paidAt: payment.paidAt,
      publicTrackPath: `/track/${booking.trackingNumber}`,
    },
  });
});
