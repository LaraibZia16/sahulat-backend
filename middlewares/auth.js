import { env } from '../config/env.js';
import { sanitizeUser, verifyAuthToken } from '../utils/authHelpers.js';
import { findUserById } from '../services/dataStore.js';
import { AppError } from '../utils/errors.js';

export async function authenticateJWT(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!token) {
      throw new AppError('Authentication required. Provide Bearer token.', 401, 'UNAUTHORIZED');
    }

    let decoded;
    try {
      decoded = verifyAuthToken(token, env.jwtSecret);
    } catch {
      throw new AppError('Invalid or expired authentication token.', 401, 'INVALID_TOKEN');
    }

    const user = await findUserById(decoded.sub);
    if (!user) {
      throw new AppError('User account no longer exists.', 401, 'USER_NOT_FOUND');
    }

    // Invalidate sessions issued before a password reset or password change
    if (Number(decoded.tokenVersion ?? 0) !== Number(user.tokenVersion ?? 0)) {
      throw new AppError(
        'Your session has expired after a security update. Please sign in again.',
        401,
        'SESSION_REVOKED'
      );
    }

    req.user = sanitizeUser(user);
    next();
  } catch (err) {
    next(err);
  }
}
