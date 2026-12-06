import { Router } from 'express';
import {
  changePassword,
  forgotPassword,
  getAuthConfig,
  getCurrentUser,
  getDemoAccounts,
  googleAuth,
  login,
  logout,
  register,
  resetPassword,
  updateProfile,
  uploadProfileAvatar,
} from '../controllers/authController.js';
import { authenticateJWT } from '../middlewares/auth.js';
import { authRateLimiter, passwordResetRateLimiter } from '../middlewares/rateLimiter.js';
import { uploadAvatarMiddleware, validateAvatarBuffer } from '../middlewares/upload.js';

const router = Router();

router.get('/config', getAuthConfig);
router.post('/register', authRateLimiter, register);
router.post('/login', authRateLimiter, login);
router.post('/google', authRateLimiter, googleAuth);
router.post('/forgot-password', passwordResetRateLimiter, forgotPassword);
router.post('/reset-password', passwordResetRateLimiter, resetPassword);
router.post('/change-password', authenticateJWT, changePassword);
router.patch('/profile', authenticateJWT, updateProfile);
router.post(
  '/profile/avatar',
  authenticateJWT,
  uploadAvatarMiddleware,
  validateAvatarBuffer,
  uploadProfileAvatar
);
router.post('/logout', authenticateJWT, logout);
router.get('/me', authenticateJWT, getCurrentUser);
router.get('/demo-accounts', getDemoAccounts);

export default router;
