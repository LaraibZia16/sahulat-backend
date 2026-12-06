import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { ROLES } from './constants.js';
import { AppError } from './errors.js';

export const BCRYPT_COST_FACTOR = 12;
export const RESET_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes

export const PROTECTED_PROFILE_FIELDS = [
  'role',
  'verificationStatus',
  'isVerified',
  'passwordHash',
  'hasPassword',
  'authProvider',
  'googleSub',
  'tokenVersion',
  'resetPasswordTokenHash',
  'resetPasswordExpiresAt',
  'resetPasswordUsedAt',
  'balancePkr',
  'email',
];

export function normalizeEmail(email) {
  if (typeof email !== 'string') return '';
  return email.trim().toLowerCase();
}

export function isValidEmail(email) {
  const normalized = normalizeEmail(email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized);
}

export function validatePasswordStrength(password) {
  if (typeof password !== 'string' || password.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { valid: false, message: 'Password must not exceed 128 characters.' };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return { valid: false, message: 'Password must include at least one letter and one number.' };
  }
  return { valid: true };
}

export async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_COST_FACTOR);
}

export async function comparePassword(password, hash) {
  if (!password || !hash) return false;
  return bcrypt.compare(password, hash);
}

/**
 * Generates a cryptographically secure random reset token and its SHA-256 digest.
 * Only the SHA-256 digest is persisted in MongoDB; the raw token is emailed once.
 */
export function generateResetToken() {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashResetToken(rawToken);
  return {
    rawToken,
    tokenHash,
    expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
  };
}

export function hashResetToken(rawToken) {
  if (typeof rawToken !== 'string' || !rawToken.trim()) return '';
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
}

export function signAuthToken(user, secret, expiresIn = '7d') {
  return jwt.sign(
    {
      sub: String(user.id || user._id),
      role: user.role,
      email: user.email,
      tokenVersion: Number(user.tokenVersion ?? 0),
    },
    secret,
    { expiresIn }
  );
}

export function verifyAuthToken(token, secret) {
  return jwt.verify(token, secret);
}

export function resolveSignupRole(requestedRole, inviteCode, expectedAdminInviteCode) {
  const role = requestedRole || ROLES.CUSTOMER;
  if (!Object.values(ROLES).includes(role)) {
    throw new AppError('Invalid role requested.', 400, 'INVALID_ROLE');
  }
  if (role === ROLES.ADMIN) {
    if (!inviteCode || typeof inviteCode !== 'string' || inviteCode.trim() !== expectedAdminInviteCode) {
      throw new AppError('Valid Admin invite code is required for Admin registration.', 403, 'INVALID_ADMIN_INVITE');
    }
  }
  return role;
}

export function assertNoProtectedProfileFields(payload) {
  if (!payload || typeof payload !== 'object') return;
  for (const field of PROTECTED_PROFILE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      throw new AppError(
        `Field "${field}" cannot be modified through profile settings.`,
        403,
        'FORBIDDEN_PROTECTED_FIELD'
      );
    }
  }
}

export function sanitizeUser(user) {
  if (!user) return null;
  const obj = typeof user.toObject === 'function' ? user.toObject() : { ...user };
  const id = String(obj._id || obj.id);
  const hasPassword =
    typeof obj.hasPassword === 'boolean'
      ? obj.hasPassword
      : Boolean(obj.passwordHash) || obj.authProvider !== 'google';
  delete obj.passwordHash;
  delete obj.password;
  delete obj.resetPasswordTokenHash;
  delete obj.resetPasswordExpiresAt;
  delete obj.resetPasswordUsedAt;
  delete obj.__v;
  return {
    id,
    fullName: obj.fullName,
    email: obj.email,
    phone: obj.phone || '',
    role: obj.role,
    area: obj.area || 'DHA',
    address: obj.address || '',
    city: obj.city || 'Karachi',
    preferredLanguage: obj.preferredLanguage || 'English',
    avatarUrl: obj.avatarUrl || '',
    authProvider: obj.authProvider || 'local',
    hasPassword,
    tokenVersion: Number(obj.tokenVersion ?? 0),
    createdAt: obj.createdAt,
  };
}
