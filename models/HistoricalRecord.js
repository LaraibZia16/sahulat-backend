import mongoose from 'mongoose';

/**
 * Stores historical synthetic Sahulat Data Pack records (bookings.csv, payments.csv)
 * so legacy CSV statuses ('Pending', 'No-show') and external payment methods
 * are preserved honestly for analytics without falsifying live booking statusHistory
 * or treating CSV payments as new user wallet transactions.
 */
const historicalRecordSchema = new mongoose.Schema(
  {
    recordType: { type: String, enum: ['booking', 'payment'], required: true, index: true },
    externalId: { type: String, required: true, unique: true, index: true },
    customerId: { type: String, index: true },
    providerId: { type: String, index: true },
    serviceId: { type: String, index: true },
    category: { type: String, index: true },
    area: { type: String, index: true },
    legacyStatus: { type: String, index: true },
    amountPkr: { type: Number, default: 0 },
    method: { type: String, default: '' },
    channel: { type: String, default: '' },
    isFlaggedFraud: { type: Boolean, default: false, index: true },
    occurredAt: { type: Date, index: true },
  },
  { timestamps: false }
);

export const HistoricalRecord =
  mongoose.models.HistoricalRecord ||
  mongoose.model('HistoricalRecord', historicalRecordSchema);
