import { Router } from 'express';
import {
  getBookingReceipt,
  getMyWallet,
  payForBooking,
  topUpMyWallet,
} from '../controllers/walletController.js';
import { authenticateJWT } from '../middlewares/auth.js';
import { authorizeRoles } from '../middlewares/rbac.js';
import { ROLES } from '../utils/constants.js';

const router = Router();

router.get('/', authenticateJWT, getMyWallet);
router.post('/topup', authenticateJWT, authorizeRoles(ROLES.CUSTOMER), topUpMyWallet);
router.post('/pay/:bookingId', authenticateJWT, authorizeRoles(ROLES.CUSTOMER), payForBooking);
router.get('/receipts/:bookingId', authenticateJWT, getBookingReceipt);

export default router;
