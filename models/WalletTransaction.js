import mongoose from 'mongoose';

const walletTransactionSchema = new mongoose.Schema(
  {
    walletId: { type: mongoose.Schema.Types.ObjectId, ref: 'Wallet', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: ['TopUp', 'Payment', 'Refund'], required: true },
    amountPkr: { type: Number, required: true, min: 1 },
    balanceAfterPkr: { type: Number, required: true, min: 0 },
    referenceId: { type: String, required: true, index: true },
    description: { type: String, required: true, trim: true },
    isSimulated: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const WalletTransaction =
  mongoose.models.WalletTransaction ||
  mongoose.model('WalletTransaction', walletTransactionSchema);
