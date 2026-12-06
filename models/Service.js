import mongoose from 'mongoose';
import { SERVICE_CATEGORIES } from '../utils/constants.js';

const serviceSchema = new mongoose.Schema(
  {
    serviceId: { type: String, required: true, unique: true, index: true },
    category: { type: String, enum: SERVICE_CATEGORIES, required: true, index: true },
    serviceName: { type: String, required: true, trim: true },
    minPricePkr: { type: Number, required: true, min: 0 },
    maxPricePkr: { type: Number, required: true, min: 0 },
    description: { type: String, trim: true, default: '' },
    isPriorityCategory: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const Service = mongoose.models.Service || mongoose.model('Service', serviceSchema);
