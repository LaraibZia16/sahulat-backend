import { asyncHandler, AppError } from '../utils/errors.js';
import {
  createReviewRecord,
  getProviderProfileById,
  listReviewsForProvider,
  listReviewsForService,
  listReviewsForUserProvider,
} from '../services/dataStore.js';
import { persistAndEmitNotification } from '../services/notificationService.js';

export const submitReview = asyncHandler(async (req, res) => {
  const { bookingId, rating, comment = '' } = req.body || {};
  if (!bookingId) {
    throw new AppError('bookingId is required.', 400, 'MISSING_BOOKING_ID');
  }

  const { review, ratingSummary } = await createReviewRecord({
    customer: req.user,
    bookingId,
    rating,
    comment,
  });

  // Notify provider if linked to a live user account
  const providerProfile = await getProviderProfileById(review.providerProfileId);
  if (providerProfile?.userId) {
    await persistAndEmitNotification({
      userId: providerProfile.userId,
      type: 'PROVIDER_REVIEWED',
      title: `New ${review.rating}-Star Review (${review.trackingNumber})`,
      message: `${review.customerName} rated your ${review.serviceName} booking ${review.rating}/5.`,
      relatedEntityId: String(review._id),
      relatedRoute: '/provider/dashboard',
    });
  }

  res.status(201).json({
    review,
    ratingSummary,
    message: 'Thank you for rating your completed service!',
  });
});

export const getMyProviderReviews = asyncHandler(async (req, res) => {
  const result = await listReviewsForUserProvider(req.user.id);
  res.json(result);
});

export const getProviderReviews = asyncHandler(async (req, res) => {
  const result = await listReviewsForProvider(req.params.providerProfileId);
  res.json(result);
});

export const getServiceReviews = asyncHandler(async (req, res) => {
  const result = await listReviewsForService(req.params.serviceId);
  res.json(result);
});
