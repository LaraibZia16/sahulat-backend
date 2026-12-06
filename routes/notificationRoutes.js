import { Router } from 'express';
import {
  getMyNotifications,
  markAllRead,
  markOneRead,
} from '../controllers/notificationController.js';
import { authenticateJWT } from '../middlewares/auth.js';

const router = Router();

router.get('/', authenticateJWT, getMyNotifications);
router.patch('/read-all', authenticateJWT, markAllRead);
router.patch('/:id/read', authenticateJWT, markOneRead);

export default router;
