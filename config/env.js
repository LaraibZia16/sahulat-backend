import crypto from 'node:crypto';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load environment variables without overriding injected values.
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const isProduction = process.env.NODE_ENV === 'production';

// Temporary credentials for local development only.
const ephemeralDevJwtSecret = crypto.randomBytes(32).toString('hex');
const ephemeralDevInviteCode = 'SAHULAT-ADMIN-DEV-2026';

// Prevent insecure production configuration.
if (isProduction) {
  const requiredVars = [
    'MONGODB_URI',
    'JWT_SECRET',
    'ADMIN_INVITE_CODE',
    'DEMO_ADMIN_EMAIL',
    'DEMO_ADMIN_PASSWORD',
    'DEMO_CUSTOMER_EMAIL',
    'DEMO_CUSTOMER_PASSWORD',
    'DEMO_PROVIDER_EMAIL',
    'DEMO_PROVIDER_PASSWORD',
    'DEMO_PENDING_PROVIDER_EMAIL',
    'DEMO_PENDING_PROVIDER_PASSWORD',
  ];

  const missing = requiredVars.filter(
    (key) => !process.env[key]?.trim()
  );

  if (missing.length > 0) {
    throw new Error(
      `[Sahulat Config] Missing production variables: ${missing.join(', ')}`
    );
  }

  if (process.env.JWT_SECRET.trim().length < 32) {
    throw new Error(
      '[Sahulat Config] JWT_SECRET must contain at least 32 characters.'
    );
  }

  if (
    process.env.ADMIN_INVITE_CODE.trim().length < 16 ||
    process.env.ADMIN_INVITE_CODE.trim() === ephemeralDevInviteCode
  ) {
    throw new Error(
      '[Sahulat Config] A secure production admin invite code is required.'
    );
  }

  const passwordKeys = [
    'DEMO_ADMIN_PASSWORD',
    'DEMO_CUSTOMER_PASSWORD',
    'DEMO_PROVIDER_PASSWORD',
    'DEMO_PENDING_PROVIDER_PASSWORD',
  ];

  const insecureDefaults = [
    'AdminSahulat@2026',
    'CustomerSahulat@2026',
    'ProviderSahulat@2026',
    'PendingSahulat@2026',
  ];

  for (const key of passwordKeys) {
    const password = process.env[key];

    if (
      password.trim().length < 12 ||
      insecureDefaults.includes(password.trim())
    ) {
      throw new Error(
        `[Sahulat Config] Secure production password required for ${key}.`
      );
    }
  }

  if (new Set(passwordKeys.map(key => process.env[key].trim())).size !== 4) {
    throw new Error(
      '[Sahulat Config] Demo accounts must use distinct passwords.'
    );
  }
}

// Centralized application configuration.
export const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction,
  port: Number(process.env.PORT || 5000),

  mongodbUri: process.env.MONGODB_URI
    ? String(process.env.MONGODB_URI).trim()
    : '',

  jwtSecret: process.env.JWT_SECRET
    ? String(process.env.JWT_SECRET).trim()
    : ephemeralDevJwtSecret,

  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',

  adminInviteCode: process.env.ADMIN_INVITE_CODE
    ? String(process.env.ADMIN_INVITE_CODE).trim()
    : ephemeralDevInviteCode,

  // Allowed frontend origins for CORS.
  frontendOrigins: (
    process.env.FRONTEND_URL ||
    'http://localhost:5173,http://localhost:3000'
  )
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean),

  primaryFrontendOrigin:
    (
      process.env.FRONTEND_URL ||
      process.env.APP_URL ||
      'http://localhost:3000'
    )
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean)[0] || 'http://localhost:3000',

  allowVercelPreviews:
    process.env.ALLOW_VERCEL_PREVIEWS === 'true',

  // Normalize Cloudinary credentials.
  cloudinary: {
    cloudName: (process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
    apiKey: (process.env.CLOUDINARY_API_KEY || '').trim(),
    apiSecret: (process.env.CLOUDINARY_API_SECRET || '').trim(),
  },

  // Google OAuth configuration.
  googleClientId: process.env.GOOGLE_CLIENT_ID
    ? String(process.env.GOOGLE_CLIENT_ID).trim()
    : '',

  // Gmail SMTP configuration.
  smtp: {
    user: process.env.GMAIL_SMTP_USER
      ? String(process.env.GMAIL_SMTP_USER).trim()
      : '',

    appPassword: process.env.GMAIL_SMTP_APP_PASSWORD
      ? String(process.env.GMAIL_SMTP_APP_PASSWORD).trim()
      : '',

    fromName: process.env.SMTP_FROM_NAME
      ? String(process.env.SMTP_FROM_NAME).trim()
      : 'Sahulat Support',
  },

  // Default credentials are restricted to development and testing.
  demoAccounts: {
    adminEmail:
      process.env.DEMO_ADMIN_EMAIL ||
      (isProduction ? '' : 'admin@sahulat.pk'),

    adminPassword:
      process.env.DEMO_ADMIN_PASSWORD ||
      (isProduction ? '' : 'AdminSahulat@2026'),

    customerEmail:
      process.env.DEMO_CUSTOMER_EMAIL ||
      (isProduction ? '' : 'laraib.customer@sahulat.pk'),

    customerPassword:
      process.env.DEMO_CUSTOMER_PASSWORD ||
      (isProduction ? '' : 'CustomerSahulat@2026'),

    providerEmail:
      process.env.DEMO_PROVIDER_EMAIL ||
      (isProduction ? '' : 'ahmed.provider@sahulat.pk'),

    providerPassword:
      process.env.DEMO_PROVIDER_PASSWORD ||
      (isProduction ? '' : 'ProviderSahulat@2026'),

    pendingProviderEmail:
      process.env.DEMO_PENDING_PROVIDER_EMAIL ||
      (isProduction ? '' : 'sana.pending@sahulat.pk'),

    pendingProviderPassword:
      process.env.DEMO_PENDING_PROVIDER_PASSWORD ||
      (isProduction ? '' : 'PendingSahulat@2026'),
  },
};

// Check Cloudinary configuration.
export function hasCloudinaryConfig() {
  return Boolean(
    env.cloudinary.cloudName &&
    env.cloudinary.apiKey &&
    env.cloudinary.apiSecret
  );
}

// Check Google OAuth configuration.
export function hasGoogleAuthConfig() {
  return Boolean(env.googleClientId);
}

// Check Gmail SMTP configuration.
export function hasSmtpConfig() {
  return Boolean(env.smtp.user && env.smtp.appPassword);
}