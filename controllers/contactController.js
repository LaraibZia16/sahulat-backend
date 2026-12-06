import { env } from '../config/env.js';
import { isValidEmail, verifyAuthToken } from '../utils/authHelpers.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { createContactMessage } from '../services/dataStore.js';
import { isPasswordRecoveryEmailConfigured } from '../services/emailService.js';

const VALID_CONTACT_CATEGORIES = [
  'General Inquiry',
  'Booking Support',
  'Provider Onboarding',
  'Wallet & Refunds',
  'Safety & Trust',
];

export const submitContactForm = asyncHandler(async (req, res) => {
  const {
    fullName,
    email,
    phone = '',
    category = 'General Inquiry',
    trackingNumber = '',
    subject,
    message,
  } = req.body || {};

  if (!fullName || String(fullName).trim().length < 2) {
    throw new AppError('Full name must be at least 2 characters.', 400, 'INVALID_NAME');
  }
  if (!isValidEmail(email)) {
    throw new AppError('Please enter a valid email address.', 400, 'INVALID_EMAIL');
  }
  if (!VALID_CONTACT_CATEGORIES.includes(category)) {
    throw new AppError('Invalid support category selected.', 400, 'INVALID_CATEGORY');
  }
  if (!subject || String(subject).trim().length < 3) {
    throw new AppError('Subject must be at least 3 characters.', 400, 'INVALID_SUBJECT');
  }
  if (!message || String(message).trim().length < 10) {
    throw new AppError('Please describe your inquiry in at least 10 characters.', 400, 'INVALID_MESSAGE');
  }

  let userId = null;
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    try {
      const decoded = verifyAuthToken(authHeader.slice(7).trim(), env.jwtSecret);
      userId = decoded.sub || null;
    } catch {
      userId = null;
    }
  }

  const submission = await createContactMessage({
    fullName,
    email,
    phone,
    category,
    trackingNumber,
    subject,
    message,
    userId,
  });

  res.status(201).json({
    submission: {
      id: String(submission._id),
      referenceId: `MSG-${String(submission._id).slice(-6).toUpperCase()}`,
      category: submission.category,
      status: submission.status,
      createdAt: submission.createdAt,
    },
    emailNotified: false,
    smtpConfigured: isPasswordRecoveryEmailConfigured(),
    message:
      'Your support message has been saved in the Sahulat Support Queue. Our team reviews inquiries between 9:00 AM and 9:00 PM PKT.',
  });
});
