import multer from 'multer';
import {
  ALLOWED_DOCUMENT_MIMES,
  ALLOWED_IMAGE_MIMES,
  MAX_AVATAR_SIZE_BYTES,
  MAX_DOCUMENT_SIZE_BYTES,
  validateUploadedAvatar,
  validateUploadedDocument,
} from '../utils/fileValidation.js';
import { AppError } from '../utils/errors.js';

const storage = multer.memoryStorage();

export const uploadDocumentMiddleware = multer({
  storage,
  limits: {
    fileSize: MAX_DOCUMENT_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_DOCUMENT_MIMES.has(file.mimetype)) {
      return cb(
        new AppError(
          `Unsupported file type "${file.mimetype}". Only PDF, PNG, JPG, and WEBP are allowed.`,
          400,
          'INVALID_FILE_TYPE'
        )
      );
    }
    cb(null, true);
  },
}).single('document');

export function validateMulterBuffer(req, res, next) {
  if (!req.file) {
    return next();
  }
  try {
    validateUploadedDocument({
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
      size: req.file.size,
      originalname: req.file.originalname,
    });
    next();
  } catch (err) {
    next(err);
  }
}

export const uploadAvatarMiddleware = multer({
  storage,
  limits: {
    fileSize: MAX_AVATAR_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      return cb(
        new AppError(
          `Unsupported image type "${file.mimetype}". Only PNG, JPG, and WEBP are allowed.`,
          400,
          'INVALID_IMAGE_TYPE'
        )
      );
    }
    cb(null, true);
  },
}).single('avatar');

export function validateAvatarBuffer(req, res, next) {
  if (!req.file) {
    return next();
  }
  try {
    validateUploadedAvatar({
      buffer: req.file.buffer,
      mimetype: req.file.mimetype,
      size: req.file.size,
      originalname: req.file.originalname,
    });
    next();
  } catch (err) {
    next(err);
  }
}
