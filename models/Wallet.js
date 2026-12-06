import mongoose from 'mongoose';

const walletSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    balancePkr: { type: Number, required: true, default: 0, min: 0 },
    isSimulated: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Wallet = mongoose.models.Wallet || mongoose.model('Wallet', walletSchema);
