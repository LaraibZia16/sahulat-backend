import { Router } from 'express';
import {
  getMyAvailability,
  getMyProviderProfile,
  getProtectedDocument,
  getProviderAvailability,
  getVerifiedProviders,
  reviewProvider,
  submitProviderApplication,
  updateMyAvailability,
  uploadProviderDocument,
} from '../controllers/providerController.js';
import { authenticateJWT } from '../middlewares/auth.js';
import { authorizeRoles } from '../middlewares/rbac.js';
import { uploadDocumentMiddleware, validateMulterBuffer } from '../middlewares/upload.js';
import { ROLES } from '../utils/constants.js';
import { asyncHandler } from '../utils/errors.js';
import { getProviderEarningsSummary } from '../services/dataStore.js';

const router = Router();

router.get('/verified', getVerifiedProviders);

router.get('/me', authenticateJWT, authorizeRoles(ROLES.PROVIDER), getMyProviderProfile);
router.get('/me/availability', authenticateJWT, authorizeRoles(ROLES.PROVIDER), getMyAvailability);
router.put('/me/availability', authenticateJWT, authorizeRoles(ROLES.PROVIDER), updateMyAvailability);
router.get(
  '/me/earnings',
  authenticateJWT,
  authorizeRoles(ROLES.PROVIDER),
  asyncHandler(async (req, res) => {
    const summary = await getProviderEarningsSummary(req.user.id);
    res.json(summary);
  })
);

router.post(
  '/apply',
  authenticateJWT,
  authorizeRoles(ROLES.PROVIDER),
  uploadDocumentMiddleware,
  validateMulterBuffer,
  submitProviderApplication
);

router.post(
  '/documents',
  authenticateJWT,
  authorizeRoles(ROLES.PROVIDER),
  uploadDocumentMiddleware,
  validateMulterBuffer,
  uploadProviderDocument
);

router.get('/:profileId/availability', getProviderAvailability);
router.get('/:profileId/documents/:docId', authenticateJWT, getProtectedDocument);

router.patch(
  '/:profileId/review',
  authenticateJWT,
  authorizeRoles(ROLES.ADMIN),
  reviewProvider
);

export default router;
