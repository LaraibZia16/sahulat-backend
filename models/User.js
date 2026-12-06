import mongoose from 'mongoose';
import { ROLES } from '../utils/constants.js';

const userSchema = new mongoose.Schema(
  {
    externalCustomerId: { type: String, index: true, sparse: true },
    fullName: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, default: '', select: false },
    hasPassword: { type: Boolean, default: true },
    authProvider: { type: String, enum: ['local', 'google'], default: 'local', index: true },
    googleSub: { type: String, sparse: true, index: true },
    tokenVersion: { type: Number, default: 0 },
    resetPasswordTokenHash: { type: String, default: null, select: false, index: true },
    resetPasswordExpiresAt: { type: Date, default: null, select: false },
    resetPasswordUsedAt: { type: Date, default: null, select: false },
    phone: { type: String, trim: true, default: '' },
    role: {
      type: String,
      enum: Object.values(ROLES),
      default: ROLES.CUSTOMER,
      required: true,
      index: true,
    },
    area: { type: String, trim: true, default: 'DHA' },
    address: { type: String, trim: true, maxlength: 300, default: '' },
    city: { type: String, trim: true, default: 'Karachi' },
    preferredLanguage: { type: String, enum: ['English', 'Roman Urdu', 'Urdu'], default: 'English' },
    avatarUrl: { type: String, trim: true, default: '' },
    avatarPublicId: { type: String, trim: true, default: '' },
  },
  { timestamps: true }
);

export const User = mongoose.models.User || mongoose.model('User', userSchema);
