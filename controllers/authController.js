import { env, hasGoogleAuthConfig } from '../config/env.js';
import {
  assertNoProtectedProfileFields,
  comparePassword,
  generateResetToken,
  hashPassword,
  hashResetToken,
  isValidEmail,
  normalizeEmail,
  resolveSignupRole,
  sanitizeUser,
  signAuthToken,
  validatePasswordStrength,
} from '../utils/authHelpers.js';
import { ROLES } from '../utils/constants.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import {
  changeUserPassword,
  consumePasswordResetToken,
  createUserAccount,
  findOrCreateGoogleCustomer,
  findUserByEmail,
  getOrCreateWallet,
  getProviderProfileByUserId,
  savePasswordResetToken,
  updateUserAvatar,
  updateUserProfile,
} from '../services/dataStore.js';
import { verifyGoogleIdToken } from '../services/googleAuthService.js';
import {
  isPasswordRecoveryEmailConfigured,
  sendPasswordResetEmail,
} from '../services/emailService.js';
import {
  isAvatarCloudinaryConfigured,
  storeProfileAvatar,
} from '../services/cloudinaryService.js';

export const getAuthConfig = asyncHandler(async (_req, res) => {
  res.json({
    googleEnabled: hasGoogleAuthConfig(),
    googleClientId: hasGoogleAuthConfig() ? env.googleClientId : '',
    smtpEnabled: isPasswordRecoveryEmailConfigured(),
    cloudinaryEnabled: isAvatarCloudinaryConfigured(),
  });
});

export const register = asyncHandler(async (req, res) => {
  const {
    fullName,
    email,
    password,
    confirmPassword,
    phone = '',
    role: requestedRole,
    inviteCode,
    area = 'DHA',
    preferredLanguage = 'English',
  } = req.body || {};

  if (!fullName || String(fullName).trim().length < 2) {
    throw new AppError('Full name must be at least 2 characters.', 400, 'INVALID_NAME');
  }

  const normalizedEmail = normalizeEmail(email);
  if (!isValidEmail(normalizedEmail)) {
    throw new AppError('Please provide a valid email address.', 400, 'INVALID_EMAIL');
  }

  const pwCheck = validatePasswordStrength(password);
  if (!pwCheck.valid) {
    throw new AppError(pwCheck.message, 400, 'WEAK_PASSWORD');
  }

  if (confirmPassword !== undefined && password !== confirmPassword) {
    throw new AppError('Password and confirm password do not match.', 400, 'PASSWORD_MISMATCH');
  }

  // Server-authoritative role check; Admin signup strictly requires server invite code
  const resolvedRole = resolveSignupRole(requestedRole, inviteCode, env.adminInviteCode);
  const passwordHash = await hashPassword(password);

  const createdUser = await createUserAccount({
    fullName: String(fullName).trim(),
    email: normalizedEmail,
    passwordHash,
    phone: String(phone).trim(),
    role: resolvedRole,
    area,
    preferredLanguage,
  });

  const safeUser = sanitizeUser(createdUser);
  const token = signAuthToken(safeUser, env.jwtSecret, env.jwtExpiresIn);

  res.status(201).json({
    token,
    user: safeUser,
  });
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body || {};
  const normalizedEmail = normalizeEmail(email);

  if (!normalizedEmail || !password) {
    throw new AppError('Email and password are required.', 400, 'MISSING_CREDENTIALS');
  }

  const user = await findUserByEmail(normalizedEmail, true);
  if (!user) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  if (user.authProvider === 'google' && !user.hasPassword) {
    throw new AppError(
      'This account uses Google Sign-In. Please click "Continue with Google" to log in.',
      400,
      'GOOGLE_ACCOUNT_ONLY'
    );
  }

  const isMatch = await comparePassword(password, user.passwordHash);
  if (!isMatch) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const safeUser = sanitizeUser(user);
  const token = signAuthToken(safeUser, env.jwtSecret, env.jwtExpiresIn);

  let providerProfile = null;
  if (safeUser.role === ROLES.PROVIDER) {
    providerProfile = await getProviderProfileByUserId(safeUser.id);
  }

  res.json({
    token,
    user: safeUser,
    providerProfile,
  });
});

export const googleAuth = asyncHandler(async (req, res) => {
  const { idToken } = req.body || {};
  const verifiedProfile = await verifyGoogleIdToken(idToken);
  const { user, isNewUser } = await findOrCreateGoogleCustomer(verifiedProfile);

  const safeUser = sanitizeUser(user);
  const token = signAuthToken(safeUser, env.jwtSecret, env.jwtExpiresIn);

  res.status(isNewUser ? 201 : 200).json({
    token,
    user: safeUser,
    isNewUser,
  });
});

export const forgotPassword = asyncHandler(async (req, res) => {
  if (!isPasswordRecoveryEmailConfigured()) {
    throw new AppError(
      'Password recovery email service is not configured yet (requires GMAIL_SMTP_USER and GMAIL_SMTP_APP_PASSWORD).',
      503,
      'SMTP_NOT_CONFIGURED'
    );
  }

  const normalizedEmail = normalizeEmail(req.body?.email);
  if (!isValidEmail(normalizedEmail)) {
    throw new AppError('Please provide a valid email address.', 400, 'INVALID_EMAIL');
  }

  const { rawToken, tokenHash, expiresAt } = generateResetToken();
  const { user } = await savePasswordResetToken({
    email: normalizedEmail,
    tokenHash,
    expiresAt,
  });

  if (user) {
    const requestOrigin =
      (req.headers.origin && String(req.headers.origin).replace(/\/+$/, '')) ||
      env.primaryFrontendOrigin;
    const baseUrl = env.frontendOrigins.includes(requestOrigin)
      ? requestOrigin
      : env.primaryFrontendOrigin;
    const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

    await sendPasswordResetEmail({
      toEmail: user.email,
      fullName: user.fullName,
      resetUrl,
    });
  }

  // Uniform non-enumerating response regardless of whether account exists
  res.json({
    ok: true,
    message:
      'If a password-based Sahulat account exists for that email address, a reset link has been sent (valid for 15 minutes).',
  });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const { token, newPassword, password, confirmPassword } = req.body || {};
  const resolvedPassword = newPassword !== undefined ? newPassword : password;
  if (!token || typeof token !== 'string' || !token.trim()) {
    throw new AppError('Password reset token is required.', 400, 'INVALID_RESET_TOKEN');
  }

  const pwCheck = validatePasswordStrength(resolvedPassword);
  if (!pwCheck.valid) {
    throw new AppError(pwCheck.message, 400, 'WEAK_PASSWORD');
  }
  if (confirmPassword !== undefined && resolvedPassword !== confirmPassword) {
    throw new AppError('Password and confirm password do not match.', 400, 'PASSWORD_MISMATCH');
  }

  const tokenHash = hashResetToken(token);
  const newPasswordHash = await hashPassword(resolvedPassword);
  await consumePasswordResetToken({ tokenHash, newPasswordHash });

  res.json({
    ok: true,
    message: 'Password reset successful. Existing sessions have been signed out; please log in with your new password.',
  });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword, confirmPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    throw new AppError('Current password and new password are required.', 400, 'MISSING_PASSWORDS');
  }
  const pwCheck = validatePasswordStrength(newPassword);
  if (!pwCheck.valid) {
    throw new AppError(pwCheck.message, 400, 'WEAK_PASSWORD');
  }
  if (newPassword !== confirmPassword) {
    throw new AppError('New password and confirm password do not match.', 400, 'PASSWORD_MISMATCH');
  }
  if (currentPassword === newPassword) {
    throw new AppError('New password must differ from your current password.', 400, 'SAME_PASSWORD');
  }

  const newPasswordHash = await hashPassword(newPassword);
  const updatedUser = await changeUserPassword({
    userId: req.user.id,
    currentPassword,
    newPasswordHash,
    comparePasswordFn: comparePassword,
  });

  const safeUser = sanitizeUser(updatedUser);
  const token = signAuthToken(safeUser, env.jwtSecret, env.jwtExpiresIn);

  res.json({
    ok: true,
    token,
    user: safeUser,
    message: 'Password updated and previous sessions revoked.',
  });
});

export const updateProfile = asyncHandler(async (req, res) => {
  assertNoProtectedProfileFields(req.body);
  const updated = await updateUserProfile({
    userId: req.user.id,
    updates: req.body || {},
  });
  const safeUser = sanitizeUser(updated);
  let providerProfile = null;
  if (safeUser.role === ROLES.PROVIDER) {
    providerProfile = await getProviderProfileByUserId(safeUser.id);
  }
  res.json({
    user: safeUser,
    providerProfile,
    message: 'Profile updated successfully.',
  });
});

export const uploadProfileAvatar = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new AppError('Please choose a PNG, JPG, or WEBP image file (max 2MB).', 400, 'FILE_REQUIRED');
  }
  const uploaded = await storeProfileAvatar({
    buffer: req.file.buffer,
    mimeType: req.file.mimetype,
    originalName: req.file.originalname,
    userId: req.user.id,
  });
  const updated = await updateUserAvatar({
    userId: req.user.id,
    avatarUrl: uploaded.avatarUrl,
    avatarPublicId: uploaded.avatarPublicId,
  });
  const safeUser = sanitizeUser(updated);
  res.json({
    user: safeUser,
    avatarUrl: safeUser.avatarUrl,
    message: 'Profile picture updated successfully.',
  });
});

export const getCurrentUser = asyncHandler(async (req, res) => {
  const user = req.user;
  let providerProfile = null;
  if (user.role === ROLES.PROVIDER) {
    providerProfile = await getProviderProfileByUserId(user.id);
  }
  const { wallet } = await getOrCreateWallet(user.id);
  res.json({
    user,
    providerProfile,
    walletBalancePkr: wallet.balancePkr,
  });
});

export const logout = asyncHandler(async (_req, res) => {
  res.json({
    ok: true,
    message: 'Session closed. Discard client token.',
  });
});

export const getDemoAccounts = asyncHandler(async (_req, res) => {
  // Never expose demo passwords in production or expose Admin invite code anywhere
  if (env.isProduction) {
    return res.json({ enabled: false, accounts: [] });
  }
  res.json({
    enabled: true,
    accounts: [
      {
        label: 'Demo Customer (Laraib)',
        role: ROLES.CUSTOMER,
        email: env.demoAccounts.customerEmail,
        password: env.demoAccounts.customerPassword,
      },
      {
        label: 'Demo Verified Provider (Ahmed - AC Repair)',
        role: ROLES.PROVIDER,
        email: env.demoAccounts.providerEmail,
        password: env.demoAccounts.providerPassword,
      },
      {
        label: 'Demo Pending Provider (Sana - Lab Test)',
        role: ROLES.PROVIDER,
        email: env.demoAccounts.pendingProviderEmail,
        password: env.demoAccounts.pendingProviderPassword,
      },
      {
        label: 'Demo Admin (Bilal)',
        role: ROLES.ADMIN,
        email: env.demoAccounts.adminEmail,
        password: env.demoAccounts.adminPassword,
      },
    ],
  });
});
