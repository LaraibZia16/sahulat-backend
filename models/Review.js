import mongoose from 'mongoose';

/**
 * Customer Review Model:
 * - Strictly 1 review per completed booking (unique index on bookingId).
 * - Indexed on providerProfileId and serviceId for fast rating aggregation.
 */
const reviewSchema = new mongoose.Schema(
  {
    bookingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      required: true,
      unique: true,
      index: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    customerName: { type: String, required: true, trim: true },
    providerProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProviderProfile',
      required: true,
      index: true,
    },
    providerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    serviceId: { type: String, required: true, index: true },
    serviceName: { type: String, required: true, trim: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, trim: true, maxlength: 1000, default: '' },
  },
  { timestamps: true }
);

reviewSchema.index({ providerProfileId: 1, createdAt: -1 });
reviewSchema.index({ serviceId: 1, createdAt: -1 });

export const Review = mongoose.models.Review || mongoose.model('Review', reviewSchema);
