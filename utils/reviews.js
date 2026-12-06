import { AppError } from './errors.js';

/**
 * Validates customer review payload before persistence.
 */
export function validateReviewInput({ rating, comment = '' }) {
  const numericRating = Number(rating);
  if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
    throw new AppError('Rating must be a whole number between 1 and 5.', 400, 'INVALID_RATING');
  }
  const cleanComment = typeof comment === 'string' ? comment.trim() : '';
  if (cleanComment.length > 1000) {
    throw new AppError('Review feedback must not exceed 1000 characters.', 400, 'COMMENT_TOO_LONG');
  }
  return {
    rating: numericRating,
    comment: cleanComment,
  };
}

/**
 * Computes exact average rating and total count strictly from valid persisted reviews.
 * Never fabricates baseline averages when zero reviews exist.
 */
export function computeRatingSummary(reviews = []) {
  const valid = Array.isArray(reviews)
    ? reviews.filter((r) => r && Number(r.rating) >= 1 && Number(r.rating) <= 5)
    : [];
  const reviewCount = valid.length;
  if (reviewCount === 0) {
    return { ratingAvg: 0, reviewCount: 0 };
  }
  const sum = valid.reduce((acc, r) => acc + Number(r.rating), 0);
  const ratingAvg = Math.round((sum / reviewCount) * 100) / 100;
  return { ratingAvg, reviewCount };
}
