const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema(
  {
    senderWallet: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Wallet',
    
    },
    receiverWallet: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Wallet',
      
    },
    amount: {
      type: Number,
      required: true,
      min: [1, 'Amount must be greater than 0'],
    },
    type: {
      type: String,
      enum: ['deposit', 'transfer', 'withdrawal'],
      required: true,
    },
    status: {
      type: String,
      enum: ['pending', 'completed', 'failed'],
      default: 'pending',
    },
    razorpayOrderId: {
      type: String,
    },
    razorpayPaymentId: {
      type: String,
    },
    description: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('Transaction', transactionSchema);
