import { Router } from 'express';
import {
  exportAdminReport,
  getBookingsAdmin,
  getDashboardAnalytics,
  getPaymentsAdmin,
  getProvidersAdmin,
  getUsersAdmin,
} from '../controllers/adminController.js';
import { authenticateJWT } from '../middlewares/auth.js';
import { authorizeRoles } from '../middlewares/rbac.js';
import { ROLES } from '../utils/constants.js';

const router = Router();

router.use(authenticateJWT, authorizeRoles(ROLES.ADMIN));

router.get('/analytics', getDashboardAnalytics);
router.get('/providers', getProvidersAdmin);
router.get('/users', getUsersAdmin);
router.get('/bookings', getBookingsAdmin);
router.get('/payments', getPaymentsAdmin);
router.get('/reports/export', exportAdminReport);

export default router;
