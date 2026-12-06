import mongoose from 'mongoose';
import { PROVIDER_STATUS, SERVICE_CATEGORIES } from '../utils/constants.js';

const documentMetaSchema = new mongoose.Schema(
  {
    docId: { type: String, required: true },
    docType: { type: String, enum: ['CNIC', 'Qualification', 'Certificate', 'Other'], default: 'CNIC' },
    originalName: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    storageProvider: { type: String, enum: ['cloudinary', 'protected-memory'], required: true },
    cloudinaryPublicId: { type: String, default: '' },
    cloudinaryResourceType: { type: String, default: 'raw' },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const providerProfileSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true, sparse: true },
    externalProviderId: { type: String, unique: true, sparse: true, index: true },
    providerName: { type: String, required: true, trim: true },
    contactPhone: { type: String, trim: true, default: '' },
    contactEmail: { type: String, trim: true, lowercase: true, default: '' },
    serviceId: { type: String, required: true, index: true },
    serviceName: { type: String, required: true, trim: true },
    category: { type: String, enum: SERVICE_CATEGORIES, required: true, index: true },
    areasServed: [{ type: String, trim: true }],
    yearsExperience: { type: Number, required: true, min: 0, max: 60 },
    ratingAvg: { type: Number, default: 0, min: 0, max: 5 },
    reviewCount: { type: Number, default: 0, min: 0 },
    verificationStatus: {
      type: String,
      enum: Object.values(PROVIDER_STATUS),
      default: PROVIDER_STATUS.PENDING,
      index: true,
    },
    rejectionReason: { type: String, trim: true, default: '' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    documents: [documentMetaSchema],
    bio: { type: String, trim: true, default: '' },
    availability: {
      timezone: { type: String, default: 'Asia/Karachi' },
      weeklySchedule: {
        type: [
          new mongoose.Schema(
            {
              dayOfWeek: { type: Number, min: 0, max: 6, required: true },
              enabled: { type: Boolean, default: true },
              slots: [{ type: String, trim: true }],
            },
            { _id: false }
          ),
        ],
        default: undefined,
      },
      blockedDates: { type: [String], default: [] },
      customDateSlots: {
        type: [
          new mongoose.Schema(
            {
              date: { type: String, required: true, trim: true },
              slots: [{ type: String, trim: true }],
            },
            { _id: false }
          ),
        ],
        default: [],
      },
    },
    isDemoAccount: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const ProviderProfile =
  mongoose.models.ProviderProfile || mongoose.model('ProviderProfile', providerProfileSchema);
