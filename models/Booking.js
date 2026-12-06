import mongoose from 'mongoose';
import { BOOKING_STATUS, PAYMENT_STATUS, ROLES } from '../utils/constants.js';

const statusHistoryEntrySchema = new mongoose.Schema(
  {
    previousStatus: { type: String, default: null },
    newStatus: { type: String, enum: Object.values(BOOKING_STATUS), required: true },
    actorId: { type: String, required: true },
    actorRole: { type: String, enum: [...Object.values(ROLES), 'System'], required: true },
    timestamp: { type: Date, default: Date.now, required: true },
    reason: { type: String, trim: true },
  },
  { _id: false }
);

const bookingSchema = new mongoose.Schema(
  {
    trackingNumber: { type: String, required: true, unique: true, index: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    customerName: { type: String, required: true, trim: true },
    providerProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProviderProfile',
      required: true,
      index: true,
    },
    providerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    providerName: { type: String, required: true, trim: true },
    serviceId: { type: String, required: true, index: true },
    serviceName: { type: String, required: true, trim: true },
    category: { type: String, required: true, index: true },
    area: { type: String, required: true, index: true },
    address: { type: String, required: true, trim: true },
    scheduledAt: { type: Date, required: true },
    slotDateKey: { type: String, trim: true, index: true }, // YYYY-MM-DD in Asia/Karachi
    timeSlot: { type: String, required: true, trim: true },
    notes: { type: String, trim: true, default: '' },
    quotedPricePkr: { type: Number, required: true, min: 0 },
    cancellationFeePkr: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: Object.values(BOOKING_STATUS),
      default: BOOKING_STATUS.REQUESTED,
      required: true,
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: Object.values(PAYMENT_STATUS),
      default: PAYMENT_STATUS.UNPAID,
      index: true,
    },
    statusHistory: {
      type: [statusHistoryEntrySchema],
      default: [],
      // Append-only enforcement at controller/store layer; never replaced via PUT/PATCH
    },
  },
  { timestamps: true }
);

// Atomic DB-level guard against overlapping active bookings for the same provider + Karachi date + slot
bookingSchema.index(
  { providerProfileId: 1, slotDateKey: 1, timeSlot: 1 },
  {
    unique: true,
    partialFilterExpression: {
      slotDateKey: { $type: 'string' },
      status: {
        $in: [
          BOOKING_STATUS.REQUESTED,
          BOOKING_STATUS.ACCEPTED,
          BOOKING_STATUS.ON_THE_WAY,
          BOOKING_STATUS.IN_PROGRESS,
        ],
      },
    },
  }
);

export const Booking = mongoose.models.Booking || mongoose.model('Booking', bookingSchema);
