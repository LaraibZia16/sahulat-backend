import { PROVIDER_STATUS, ROLES } from '../utils/constants.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import {
  getProviderAvailabilityCalendar,
  getProviderProfileById,
  getProviderProfileByUserId,
  listVerifiedProviders,
  reviewProviderApplication,
  updateProviderAvailability,
  upsertProviderApplication,
} from '../services/dataStore.js';
import {
  retrieveProtectedDocument,
  storeProviderDocument,
} from '../services/cloudinaryService.js';
import { persistAndEmitNotification } from '../services/notificationService.js';

export const getVerifiedProviders = asyncHandler(async (req, res) => {
  const { category = '', area = '', search = '' } = req.query;
  const providers = await listVerifiedProviders({ category, area, search });
  res.json({ providers });
});

export const getMyProviderProfile = asyncHandler(async (req, res) => {
  const profile = await getProviderProfileByUserId(req.user.id);
  res.json({ profile });
});

export const getProviderAvailability = asyncHandler(async (req, res) => {
  const { profileId } = req.params;
  const { days = 14, startDate = '' } = req.query;
  const calendar = await getProviderAvailabilityCalendar({
    providerProfileId: profileId,
    days,
    startDateKey: startDate,
  });
  res.json(calendar);
});

export const getMyAvailability = asyncHandler(async (req, res) => {
  const profile = await getProviderProfileByUserId(req.user.id);
  if (!profile) {
    return res.json({
      providerProfileId: null,
      calendar: [],
      availability: null,
    });
  }
  const { days = 14, startDate = '' } = req.query;
  const calendar = await getProviderAvailabilityCalendar({
    providerProfileId: profile._id,
    days,
    startDateKey: startDate,
  });
  res.json(calendar);
});

export const updateMyAvailability = asyncHandler(async (req, res) => {
  const updated = await updateProviderAvailability({
    userId: req.user.id,
    availabilityPayload: req.body,
  });
  const calendar = await getProviderAvailabilityCalendar({
    providerProfileId: updated._id,
    days: 14,
  });
  res.json({
    profile: updated,
    ...calendar,
    message: 'Availability schedule updated successfully.',
  });
});

export const submitProviderApplication = asyncHandler(async (req, res) => {
  const { serviceId, areasServed, yearsExperience, contactPhone, bio, docType = 'CNIC' } =
    req.body || {};

  let uploadedDocMeta = null;
  if (req.file) {
    uploadedDocMeta = await storeProviderDocument({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      sizeBytes: req.file.size,
      docType,
      providerId: req.user.id,
    });
  }

  const profile = await upsertProviderApplication({
    user: req.user,
    serviceId,
    areasServed,
    yearsExperience,
    contactPhone,
    bio,
    uploadedDocMeta,
  });

  res.status(200).json({
    profile,
    message: 'Provider application updated successfully.',
  });
});

export const uploadProviderDocument = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw new AppError('Please attach a valid PDF or image document.', 400, 'FILE_REQUIRED');
  }
  const profile = await getProviderProfileByUserId(req.user.id);
  if (!profile) {
    throw new AppError(
      'Please submit your provider service profile before uploading additional documents.',
      400,
      'PROFILE_REQUIRED'
    );
  }

  const uploadedDocMeta = await storeProviderDocument({
    buffer: req.file.buffer,
    originalName: req.file.originalname,
    mimeType: req.file.mimetype,
    sizeBytes: req.file.size,
    docType: req.body?.docType || 'Qualification',
    providerId: req.user.id,
  });

  const updated = await upsertProviderApplication({
    user: req.user,
    serviceId: profile.serviceId,
    areasServed: profile.areasServed,
    yearsExperience: profile.yearsExperience,
    contactPhone: profile.contactPhone,
    bio: profile.bio,
    uploadedDocMeta,
  });

  res.status(201).json({
    document: uploadedDocMeta,
    profile: updated,
  });
});

export const getProtectedDocument = asyncHandler(async (req, res) => {
  const { profileId, docId } = req.params;
  const profile = await getProviderProfileById(profileId);
  if (!profile) {
    throw new AppError('Provider profile not found.', 404, 'PROVIDER_NOT_FOUND');
  }

  // Sensitive documents restricted strictly to owning provider and authorized Admins
  const isOwner = profile.userId && String(profile.userId) === String(req.user.id);
  const isAdmin = req.user.role === ROLES.ADMIN;
  if (!isOwner && !isAdmin) {
    throw new AppError(
      'Forbidden: Only the owning provider or an Admin can access verification documents.',
      403,
      'FORBIDDEN_DOCUMENT_ACCESS'
    );
  }

  const docMeta = (profile.documents || []).find((d) => d.docId === docId);
  if (!docMeta) {
    throw new AppError('Document not found on this provider profile.', 404, 'DOCUMENT_NOT_FOUND');
  }

  const resolved = await retrieveProtectedDocument(docMeta);
  if (resolved.kind === 'redirect') {
    return res.redirect(resolved.url);
  }
  res.setHeader('Content-Type', resolved.mimeType);
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(resolved.originalName)}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.send(resolved.buffer);
});

export const reviewProvider = asyncHandler(async (req, res) => {
  const { profileId } = req.params;
  const { decision, rejectionReason = '' } = req.body || {};

  const updated = await reviewProviderApplication({
    profileId,
    adminUserId: req.user.id,
    decision,
    rejectionReason,
  });

  if (updated.userId) {
    const isVerified = updated.verificationStatus === PROVIDER_STATUS.VERIFIED;
    await persistAndEmitNotification({
      userId: updated.userId,
      type: 'PROVIDER_VERIFICATION',
      title: isVerified
        ? 'Provider Application Verified'
        : 'Provider Application Rejected',
      message: isVerified
        ? 'Congratulations! Your Sahulat provider account is Verified and eligible for bookings.'
        : `Your provider application was rejected: ${updated.rejectionReason}`,
      relatedEntityId: String(updated._id),
      relatedRoute: '/provider/dashboard',
      socketEvent: 'provider:verification_updated',
      socketPayload: {
        profileId: String(updated._id),
        verificationStatus: updated.verificationStatus,
        rejectionReason: updated.rejectionReason || '',
      },
    });
  }

  res.json({
    profile: updated,
  });
});
