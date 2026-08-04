const express = require('express');
const crypto = require('crypto');
const Razorpay = require('razorpay');
const Wallet = require('../models/Wallet');
const Transaction = require('../models/Transaction');
const { protect } = require('../middleware/auth');

const router = express.Router();

// Initialize Razorpay only if key is not mock and exists
let razorpay = null;
const isRazorpayMock =
  !process.env.RAZORPAY_KEY_ID ||
  process.env.RAZORPAY_KEY_ID === 'mock_key_id' ||
  !process.env.RAZORPAY_KEY_SECRET ||
  process.env.RAZORPAY_KEY_SECRET === 'mock_key_secret';

if (!isRazorpayMock) {
  try {
    razorpay = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });
    console.log('Razorpay SDK Initialized successfully.');
  } catch (error) {
    console.error('Error initializing Razorpay:', error.message);
  }
} else {
  console.log('Razorpay is running in Mock Mode (using mock keys).');
}

// @route   GET /api/payment/config
// @desc    Get public payment gateway configurations (like key_id)
// @access  Private
router.get('/config', protect, (req, res) => {
  res.json({
    success: true,
    isMock: isRazorpayMock,
    razorpayKeyId: isRazorpayMock ? null : process.env.RAZORPAY_KEY_ID,
  });
});

// @route   POST /api/payment/razorpay/order
// @desc    Create a Razorpay order
// @access  Private
router.post('/razorpay/order', protect, async (req, res) => {
  const { amount } = req.body;
  const depositAmount = Number(amount);

  if (!depositAmount || depositAmount <= 0) {
    return res.status(400).json({ success: false, message: 'Please enter a valid amount' });
  }

  if (isRazorpayMock || !razorpay) {
    return res.status(400).json({
      success: false,
      message: 'Razorpay keys are not configured. Please use Mock Top-up mode.',
      isMock: true,
    });
  }

  try {
    const userWallet = await Wallet.findOne({ userId: req.user._id });
    if (!userWallet) {
      return res.status(404).json({ success: false, message: 'Wallet not found' });
    }

    // Razorpay amount is in paise (1 INR = 100 paise)
    const options = {
      amount: depositAmount * 100,
      currency: 'INR',
      receipt: `receipt_topup_${Date.now()}`,
    };

    const order = await razorpay.orders.create(options);

    // Create a pending transaction in database
    await Transaction.create({
      receiverWallet: userWallet._id,
      amount: depositAmount,
      type: 'deposit',
      status: 'pending',
      razorpayOrderId: order.id,
      description: 'Razorpay Wallet Deposit',
    });

    res.json({
      success: true,
      order,
    });
  } catch (error) {
    console.error('Create Razorpay Order Error:', error.message);
    res.status(500).json({ success: false, message: 'Failed to create payment order' });
  }
});

// @route   POST /api/payment/razorpay/verify
// @desc    Verify Razorpay payment signature and credit wallet
// @access  Private
router.post('/razorpay/verify', protect, async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return res.status(400).json({ success: false, message: 'Payment credentials missing' });
  }

  try {
    // 1. Verify the signature
    const hmac = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET);
    hmac.update(razorpay_order_id + '|' + razorpay_payment_id);
    const generated_signature = hmac.digest('hex');

    if (generated_signature !== razorpay_signature) {
      // Find and fail the transaction
      await Transaction.findOneAndUpdate(
        { razorpayOrderId: razorpay_order_id },
        { status: 'failed', description: 'Razorpay payment signature verification failed' }
      );
      return res.status(400).json({ success: false, message: 'Invalid payment signature' });
    }

    // 2. Fetch pending transaction
    const transaction = await Transaction.findOne({
      razorpayOrderId: razorpay_order_id,
      status: 'pending',
    });

    if (!transaction) {
      return res.status(404).json({ success: false, message: 'Pending transaction record not found' });
    }

    // 3. Update transaction status
    transaction.status = 'completed';
    transaction.razorpayPaymentId = razorpay_payment_id;
    await transaction.save();

    // 4. Credit user's wallet
    const updatedWallet = await Wallet.findOneAndUpdate(
      { _id: transaction.receiverWallet },
      { $inc: { balance: transaction.amount } },
      { new: true }
    );

    res.json({
      success: true,
      message: 'Payment verified and wallet credited successfully',
      newBalance: updatedWallet.balance,
      transactionId: transaction._id,
    });
  } catch (error) {
    console.error('Verify Razorpay Payment Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error during payment verification' });
  }
});

// @route   POST /api/payment/mock/topup
// @desc    Instantly credit wallet for testing (bypassing gateway)
// @access  Private
router.post('/mock/topup', protect, async (req, res) => {
  const { amount } = req.body;
  const depositAmount = Number(amount);

  if (!depositAmount || depositAmount <= 0) {
    return res.status(400).json({ success: false, message: 'Please enter a valid amount' });
  }

  try {
    const userWallet = await Wallet.findOne({ userId: req.user._id });
    if (!userWallet) {
      return res.status(404).json({ success: false, message: 'Wallet not found' });
    }

    // Credit wallet atomically
    const updatedWallet = await Wallet.findOneAndUpdate(
      { userId: req.user._id },
      { $inc: { balance: depositAmount } },
      { new: true }
    );

    // Record mock transaction
    const transaction = await Transaction.create({
      receiverWallet: userWallet._id,
      amount: depositAmount,
      type: 'deposit',
      status: 'completed',
      description: 'Mock Wallet Top-up (Demo)',
    });

    res.json({
      success: true,
      message: `Mock top-up of ₹${depositAmount} successful!`,
      newBalance: updatedWallet.balance,
      transactionId: transaction._id,
    });
  } catch (error) {
    console.error('Mock Top-up Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error during mock top-up' });
  }
});

module.exports = router;
