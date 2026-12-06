import { Router } from 'express';
import {
  getMyProviderReviews,
  getProviderReviews,
  getServiceReviews,
  submitReview,
} from '../controllers/reviewController.js';
import { authenticateJWT } from '../middlewares/auth.js';
import { authorizeRoles } from '../middlewares/rbac.js';
import { ROLES } from '../utils/constants.js';

const router = Router();

router.post('/', authenticateJWT, authorizeRoles(ROLES.CUSTOMER), submitReview);
router.get('/me', authenticateJWT, authorizeRoles(ROLES.PROVIDER), getMyProviderReviews);
router.get('/provider/:providerProfileId', getProviderReviews);
router.get('/service/:serviceId', getServiceReviews);

export default router;
