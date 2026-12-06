import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema(
  {
    receiptNumber: { type: String, required: true, unique: true, index: true },
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, unique: true, index: true },
    trackingNumber: { type: String, required: true, index: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    providerProfileId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProviderProfile', required: true, index: true },
    providerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    amountPkr: { type: Number, required: true, min: 1 },
    method: { type: String, enum: ['Sahulat Wallet'], default: 'Sahulat Wallet', required: true },
    status: { type: String, enum: ['Succeeded', 'Refunded'], default: 'Succeeded', required: true },
    idempotencyKey: { type: String, required: true },
    payloadFingerprint: { type: String, required: true },
    isSimulated: { type: Boolean, default: true },
    paidAt: { type: Date, default: Date.now, required: true },
  },
  { timestamps: true }
);

paymentSchema.index({ customerId: 1, idempotencyKey: 1 }, { unique: true });

export const Payment = mongoose.models.Payment || mongoose.model('Payment', paymentSchema);
