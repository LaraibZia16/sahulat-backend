import { AppError } from './errors.js';

export const ALLOWED_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export const MAX_DOCUMENT_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Inspects leading magic bytes of an uploaded Buffer to verify genuine PDF/PNG/JPEG/WebP content
 * regardless of spoofed filename or Content-Type header.
 */
export function detectMagicMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }

  // %PDF-
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

export function validateUploadedDocument({ buffer, mimetype, size, originalname }) {
  if (!ALLOWED_DOCUMENT_MIMES.has(mimetype)) {
    throw new AppError(
      `Unsupported document type "${mimetype}". Allowed: PDF, PNG, JPG, WEBP.`,
      400,
      'INVALID_FILE_TYPE'
    );
  }
  if (!size || size <= 0 || size > MAX_DOCUMENT_SIZE_BYTES) {
    throw new AppError(
      'Document size must be between 1 byte and 5 MB.',
      400,
      'INVALID_FILE_SIZE'
    );
  }
  const detectedMime = detectMagicMime(buffer);
  if (!detectedMime || !ALLOWED_DOCUMENT_MIMES.has(detectedMime)) {
    throw new AppError(
      `File content of "${originalname || 'upload'}" failed magic-byte validation.`,
      400,
      'INVALID_FILE_CONTENT'
    );
  }
  // Allow image/jpeg vs image/jpg normalization, otherwise require matching category
  if (detectedMime !== mimetype) {
    throw new AppError(
      `Declared MIME type (${mimetype}) does not match actual file content (${detectedMime}).`,
      400,
      'MIME_CONTENT_MISMATCH'
    );
  }

  return {
    validatedMime: detectedMime,
    sizeBytes: size,
  };
}

export const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
export const MAX_AVATAR_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB

export function validateUploadedAvatar({ buffer, mimetype, size, originalname }) {
  if (!ALLOWED_IMAGE_MIMES.has(mimetype)) {
    throw new AppError(
      `Unsupported avatar image "${mimetype}". Only PNG, JPG, and WEBP are allowed.`,
      400,
      'INVALID_IMAGE_TYPE'
    );
  }
  if (!size || size <= 0 || size > MAX_AVATAR_SIZE_BYTES) {
    throw new AppError('Profile photo must be between 1 byte and 2 MB.', 400, 'INVALID_IMAGE_SIZE');
  }
  const detectedMime = detectMagicMime(buffer);
  if (!detectedMime || !ALLOWED_IMAGE_MIMES.has(detectedMime)) {
    throw new AppError(
      `Image content of "${originalname || 'avatar'}" failed magic-byte validation.`,
      400,
      'INVALID_IMAGE_CONTENT'
    );
  }
  if (detectedMime !== mimetype) {
    throw new AppError(
      `Declared image type (${mimetype}) does not match file content (${detectedMime}).`,
      400,
      'MIME_CONTENT_MISMATCH'
    );
  }
  return { validatedMime: detectedMime, sizeBytes: size };
}
