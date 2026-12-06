import crypto from 'node:crypto';
import { getCloudinaryClient } from '../config/cloudinary.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';

// In-memory protected vault used ONLY in development/test preview when Cloudinary credentials are not set.
// Never exposed via static public routes; strictly served via authenticated RBAC + ownership endpoints.
const devProtectedBufferVault = new Map();

let customAvatarUploaderForTests = null;

/**
 * Allows automated integration tests to inject a stubbed Cloudinary avatar uploader
 * without simulating success in normal runtime when credentials are absent.
 */
export function setAvatarUploaderForTests(uploaderFn) {
  customAvatarUploaderForTests = uploaderFn;
}

export function isAvatarCloudinaryConfigured() {
  return Boolean(customAvatarUploaderForTests) || Boolean(getCloudinaryClient());
}

export async function storeProviderDocument({ buffer, originalName, mimeType, sizeBytes, docType, providerId }) {
  const docId = `doc_${crypto.randomBytes(10).toString('hex')}`;
  const cloudinary = getCloudinaryClient();

  if (cloudinary) {
    const resourceType = mimeType === 'application/pdf' ? 'raw' : 'image';
    const uploadResult = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: `sahulat/provider-docs/${providerId}`,
          public_id: docId,
          resource_type: resourceType,
          type: 'authenticated', // Restricted: requires signed URLs, never unrestricted public URL
          access_mode: 'authenticated',
        },
        (err, result) => {
          if (err) reject(err);
          else resolve(result);
        }
      );
      stream.end(buffer);
    });

    return {
      docId,
      docType: docType || 'CNIC',
      originalName,
      mimeType,
      sizeBytes,
      storageProvider: 'cloudinary',
      cloudinaryPublicId: uploadResult.public_id,
      cloudinaryResourceType: resourceType,
      uploadedAt: new Date().toISOString(),
    };
  }

  if (env.isProduction) {
    throw new AppError(
      'Cloudinary credentials are required for provider document uploads in production.',
      503,
      'CLOUDINARY_NOT_CONFIGURED'
    );
  }

  devProtectedBufferVault.set(docId, {
    buffer: Buffer.from(buffer),
    mimeType,
    originalName,
  });

  return {
    docId,
    docType: docType || 'CNIC',
    originalName,
    mimeType,
    sizeBytes,
    storageProvider: 'protected-memory',
    cloudinaryPublicId: '',
    cloudinaryResourceType: 'raw',
    uploadedAt: new Date().toISOString(),
  };
}

export async function retrieveProtectedDocument(docMeta) {
  if (!docMeta) {
    throw new AppError('Document metadata not found.', 404, 'DOCUMENT_NOT_FOUND');
  }

  if (docMeta.storageProvider === 'cloudinary') {
    const cloudinary = getCloudinaryClient();
    if (!cloudinary) {
      throw new AppError('Cloudinary client unavailable.', 503, 'CLOUDINARY_NOT_CONFIGURED');
    }
    const signedUrl = cloudinary.url(docMeta.cloudinaryPublicId, {
      resource_type: docMeta.cloudinaryResourceType || 'raw',
      type: 'authenticated',
      sign_url: true,
      expires_at: Math.floor(Date.now() / 1000) + 120,
    });
    return { kind: 'redirect', url: signedUrl };
  }

  const stored = devProtectedBufferVault.get(docMeta.docId);
  if (!stored) {
    throw new AppError('Document file content expired or not found in dev vault.', 404, 'DOCUMENT_NOT_FOUND');
  }
  return {
    kind: 'buffer',
    buffer: stored.buffer,
    mimeType: stored.mimeType,
    originalName: stored.originalName,
  };
}

export async function storeProfileAvatar({ buffer, mimeType, originalName, userId }) {
  const avatarId = `avatar_${crypto.randomBytes(10).toString('hex')}`;

  if (customAvatarUploaderForTests) {
    return customAvatarUploaderForTests({ avatarId, buffer, mimeType, originalName, userId });
  }

  const cloudinary = getCloudinaryClient();
  if (!cloudinary) {
    throw new AppError(
      'Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are required to upload profile pictures.',
      503,
      'CLOUDINARY_NOT_CONFIGURED'
    );
  }

  const uploadResult = await new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: `sahulat/avatars/${userId}`,
        public_id: avatarId,
        resource_type: 'image',
        transformation: [{ width: 400, height: 400, crop: 'fill', gravity: 'face' }],
      },
      (err, result) => {
        if (err) reject(err);
        else resolve(result);
      }
    );
    stream.end(buffer);
  });

  return {
    avatarUrl: uploadResult.secure_url,
    avatarPublicId: uploadResult.public_id,
    storageProvider: 'cloudinary',
  };
}
