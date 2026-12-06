import nodemailer from 'nodemailer';
import { env, hasSmtpConfig } from '../config/env.js';
import { AppError } from '../utils/errors.js';

let customTransporterForTests = null;

/**
 * Allows automated tests to inject an in-memory transport stub without altering production behavior.
 */
export function setEmailTransporterForTests(transporter) {
  customTransporterForTests = transporter;
}

function getTransporter() {
  if (customTransporterForTests) {
    return customTransporterForTests;
  }
  if (!hasSmtpConfig()) {
    throw new AppError(
      'Password recovery email service requires Gmail SMTP credentials (GMAIL_SMTP_USER and GMAIL_SMTP_APP_PASSWORD).',
      503,
      'SMTP_NOT_CONFIGURED'
    );
  }
  return nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: env.smtp.user,
      pass: env.smtp.appPassword,
    },
  });
}

export function isPasswordRecoveryEmailConfigured() {
  return Boolean(customTransporterForTests) || hasSmtpConfig();
}

function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Sends a professionally branded Sahulat password reset email via Gmail SMTP.
 * The raw token is transmitted only in the reset link and never logged or stored.
 */
export async function sendPasswordResetEmail({ toEmail, fullName, resetUrl }) {
  const transporter = getTransporter();
  const safeName = escapeHtml(fullName || 'Sahulat User');
  const safeUrl = escapeHtml(resetUrl);
  const fromAddress = env.smtp.user
    ? `"${env.smtp.fromName}" <${env.smtp.user}>`
    : '"Sahulat Support" <noreply@sahulat.pk>';

  const html = `
    <div style="font-family: 'DM Sans', Arial, sans-serif; background-color: #F8FAFC; padding: 32px 16px; color: #0F172A;">
      <div style="max-width: 560px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 16px; overflow: hidden;">
        <div style="background-color: #134E4A; padding: 24px 28px; color: #FFFFFF;">
          <div style="font-size: 22px; font-weight: 800; letter-spacing: -0.02em;">Sahulat</div>
          <div style="font-size: 12px; color: #CCFBF1; margin-top: 2px;">One App for Everyday Services</div>
        </div>
        <div style="padding: 28px;">
          <h1 style="margin: 0 0 12px; font-size: 20px; font-weight: 700; color: #0F172A;">
            Reset your Sahulat password
          </h1>
          <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #334155;">
            Assalam-o-Alaikum ${safeName}, we received a request to reset the password for your Sahulat account.
          </p>
          <p style="margin: 0 0 22px; font-size: 14px; line-height: 1.6; color: #334155;">
            Click the button below to choose a new password. For your security, this link expires in
            <strong>15 minutes</strong> and can only be used once.
          </p>
          <div style="margin: 24px 0;">
            <a href="${safeUrl}" style="display: inline-block; background-color: #0F766E; color: #FFFFFF; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 24px; border-radius: 10px;">
              Reset Password
            </a>
          </div>
          <p style="margin: 0 0 8px; font-size: 12px; color: #64748B;">
            If the button does not work, copy and paste this link into your browser:
          </p>
          <p style="margin: 0 0 20px; font-size: 12px; word-break: break-all; color: #0F766E;">
            ${safeUrl}
          </p>
          <hr style="border: none; border-top: 1px solid #E2E8F0; margin: 20px 0;" />
          <p style="margin: 0; font-size: 12px; color: #64748B;">
            If you did not request a password reset, you can safely ignore this email. Your existing password remains unchanged.
          </p>
        </div>
      </div>
    </div>
  `;

  const text = [
    `Assalam-o-Alaikum ${fullName || 'Sahulat User'},`,
    '',
    'We received a request to reset your Sahulat password.',
    'This link expires in 15 minutes and can only be used once:',
    resetUrl,
    '',
    'If you did not request this change, you can safely ignore this message.',
  ].join('\n');

  await transporter.sendMail({
    from: fromAddress,
    to: toEmail,
    subject: 'Sahulat — Password Reset Request (Expires in 15 Minutes)',
    text,
    html,
  });
}
