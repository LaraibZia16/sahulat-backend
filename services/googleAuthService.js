import { OAuth2Client } from 'google-auth-library';
import { env, hasGoogleAuthConfig } from '../config/env.js';
import { AppError } from '../utils/errors.js';

let oauthClient = null;
let customVerifierForTests = null;

export function setGoogleVerifierForTests(verifierFn) {
  customVerifierForTests = verifierFn;
}

function getOAuthClient() {
  if (!oauthClient && env.googleClientId) {
    oauthClient = new OAuth2Client(env.googleClientId);
  }
  return oauthClient;
}

/**
 * Verifies a Google Identity Services ID token on the backend.
 * Checks token signature, audience (GOOGLE_CLIENT_ID), and verified email flag.
 */
export async function verifyGoogleIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string' || !idToken.trim()) {
    throw new AppError('Google ID token is required.', 400, 'MISSING_GOOGLE_TOKEN');
  }

  if (customVerifierForTests) {
    return customVerifierForTests(idToken.trim(), env.googleClientId);
  }

  if (!hasGoogleAuthConfig()) {
    throw new AppError(
      'Google Sign-In is not configured on this server. Set GOOGLE_CLIENT_ID.',
      503,
      'GOOGLE_AUTH_NOT_CONFIGURED'
    );
  }

  let ticket;
  try {
    const client = getOAuthClient();
    ticket = await client.verifyIdToken({
      idToken: idToken.trim(),
      audience: env.googleClientId,
    });
  } catch {
    throw new AppError('Invalid or expired Google ID token.', 401, 'INVALID_GOOGLE_TOKEN');
  }

  const payload = ticket?.getPayload();
  if (!payload) {
    throw new AppError('Google token payload could not be verified.', 401, 'INVALID_GOOGLE_TOKEN');
  }

  if (payload.aud !== env.googleClientId) {
    throw new AppError('Google token audience mismatch.', 401, 'INVALID_GOOGLE_AUDIENCE');
  }

  if (!payload.email || payload.email_verified !== true) {
    throw new AppError(
      'Google account email must be verified before signing in.',
      403,
      'GOOGLE_EMAIL_UNVERIFIED'
    );
  }

  return {
    sub: String(payload.sub),
    email: String(payload.email).trim().toLowerCase(),
    fullName: String(payload.name || payload.email.split('@')[0]).trim(),
    picture: typeof payload.picture === 'string' ? payload.picture : '',
  };
}
