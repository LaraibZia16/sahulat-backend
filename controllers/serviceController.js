import { KARACHI_AREAS, SERVICE_CATEGORIES, STANDARD_TIME_SLOTS } from '../utils/constants.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import {
  getPublicMarketplaceHighlights,
  getServiceDetailWithProviders,
  listReviewsForService,
  listServices,
} from '../services/dataStore.js';

export const getCatalogue = asyncHandler(async (req, res) => {
  const { search = '', category = '', area = '' } = req.query;
  const services = await listServices({ search, category, area });
  res.json({
    services,
    categories: SERVICE_CATEGORIES,
    areas: KARACHI_AREAS,
  });
});

export const getServiceDetail = asyncHandler(async (req, res) => {
  const { serviceId } = req.params;
  const { area = '' } = req.query;
  const [result, reviewsResult] = await Promise.all([
    getServiceDetailWithProviders(serviceId, area),
    listReviewsForService(serviceId),
  ]);
  if (!result) {
    throw new AppError(`Service "${serviceId}" not found.`, 404, 'SERVICE_NOT_FOUND');
  }
  res.json({
    ...result,
    recentReviews: reviewsResult.reviews.slice(0, 10),
    reviewSummary: reviewsResult.summary,
  });
});

export const getMarketplaceHighlights = asyncHandler(async (_req, res) => {
  const highlights = await getPublicMarketplaceHighlights();
  res.json({
    ...highlights,
    areas: KARACHI_AREAS,
    categoriesList: SERVICE_CATEGORIES,
  });
});

export const getPlatformMeta = asyncHandler(async (_req, res) => {
  res.json({
    categories: SERVICE_CATEGORIES,
    areas: KARACHI_AREAS,
    timeSlots: STANDARD_TIME_SLOTS,
  });
});
