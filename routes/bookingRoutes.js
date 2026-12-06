import { Router } from 'express';
import {
  createBooking,
  getBookingDetail,
  getBookings,
  getPublicTrackingInfo,
  rejectHistoryMutation,
  updateBookingStatus,
} from '../controllers/bookingController.js';
import { authenticateJWT } from '../middlewares/auth.js';
import { authorizeRoles } from '../middlewares/rbac.js';
import { ROLES } from '../utils/constants.js';

const router = Router();

// Public non-PII QR tracking route
router.get('/public-track/:trackingNumber', getPublicTrackingInfo);

router.post('/', authenticateJWT, authorizeRoles(ROLES.CUSTOMER), createBooking);
router.get('/', authenticateJWT, getBookings);
router.get('/:id', authenticateJWT, getBookingDetail);
router.patch('/:id/status', authenticateJWT, updateBookingStatus);

// Explicitly block any attempts to modify or delete append-only statusHistory
router.all('/:id/history', authenticateJWT, rejectHistoryMutation);

export default router;
