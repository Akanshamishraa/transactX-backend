const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/User');
const Wallet = require('../models/Wallet');
const Transaction = require('../models/Transaction');
const { protect } = require('../middleware/auth');

const router = express.Router();

// @route   GET /api/wallet/balance
// @desc    Get user's wallet balance
// @access  Private
router.get('/balance', protect, async (req, res) => {
  try {
    const wallet = await Wallet.findOne({ userId: req.user._id });
    if (!wallet) {
      return res.status(404).json({ success: false, message: 'Wallet not found' });
    }
    res.json({ success: true, balance: wallet.balance, currency: wallet.currency });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// @route   GET /api/wallet/search-users
// @desc    Search for users to send money to (excluding self and admins)
// @access  Private
router.get('/search-users', protect, async (req, res) => {
  const query = req.query.query;
  if (!query) {
    return res.json({ success: true, users: [] });
  }

  try {
    const users = await User.find({
      $and: [
        {
          $or: [
            { name: { $regex: query, $options: 'i' } },
            { email: { $regex: query, $options: 'i' } },
          ],
        },
        { _id: { $ne: req.user._id } }, // Exclude self
        { role: 'user' }, // Only users, not admins
        { isActive: true }, // Only active accounts
      ],
    })
      .select('name email')
      .limit(10);

    res.json({ success: true, users });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// @route   POST /api/wallet/transfer
// @desc    Transfer money to another user
// @access  Private
router.post('/transfer', protect, async (req, res) => {
  const { recipientEmail, amount, description } = req.body;
  const transferAmount = Number(amount);

  if (!recipientEmail || !transferAmount || transferAmount <= 0) {
    return res.status(400).json({
      success: false,
      message: 'Please provide a valid recipient email and an amount greater than 0',
    });
  }

  try {
    // 1. Find sender's wallet
    const senderWallet = await Wallet.findOne({ userId: req.user._id });
    if (!senderWallet) {
      return res.status(404).json({ success: false, message: 'Sender wallet not found' });
    }

    // 2. Check if sender has enough balance
    if (senderWallet.balance < transferAmount) {
      return res.status(400).json({ success: false, message: 'Insufficient balance' });
    }

    // 3. Find recipient user
    const recipientUser = await User.findOne({ email: recipientEmail.toLowerCase(), isActive: true });
    if (!recipientUser) {
      return res.status(404).json({ success: false, message: 'Recipient not found or account inactive' });
    }

    // Check if sending to self
    if (recipientUser._id.toString() === req.user._id.toString()) {
      return res.status(400).json({ success: false, message: 'Cannot transfer money to yourself' });
    }

    // 4. Find recipient's wallet
    const receiverWallet = await Wallet.findOne({ userId: recipientUser._id });
    if (!receiverWallet) {
      return res.status(404).json({ success: false, message: 'Recipient wallet not found' });
    }

    // 5. Deduct from sender atomically
    // We check that sender has at least the transferAmount to prevent race condition balance overdraft
    const updatedSenderWallet = await Wallet.findOneAndUpdate(
      { userId: req.user._id, balance: { $gte: transferAmount } },
      { $inc: { balance: -transferAmount } },
      { new: true }
    );

    if (!updatedSenderWallet) {
      return res.status(400).json({ success: false, message: 'Transfer failed: Insufficient balance or concurrency issue' });
    }

    // 6. Credit recipient atomically
    const updatedReceiverWallet = await Wallet.findOneAndUpdate(
      { userId: recipientUser._id },
      { $inc: { balance: transferAmount } },
      { new: true }
    );

    // Rollback sender if receiver credit fails (extremely rare, but critical for ledger accuracy)
    if (!updatedReceiverWallet) {
      await Wallet.findOneAndUpdate(
        { userId: req.user._id },
        { $inc: { balance: transferAmount } }
      );
      return res.status(500).json({ success: false, message: 'Transfer failed to credit recipient' });
    }

    // 7. Record transaction
    const transaction = await Transaction.create({
      senderWallet: senderWallet._id,
      receiverWallet: receiverWallet._id,
      amount: transferAmount,
      type: 'transfer',
      status: 'completed',
      description: description || `Transfer to ${recipientUser.name}`,
    });

    res.json({
      success: true,
      message: `Successfully transferred ₹${transferAmount} to ${recipientUser.name}`,
      transactionId: transaction._id,
      newBalance: updatedSenderWallet.balance,
    });
  } catch (error) {
    console.error('Transfer Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error during transfer' });
  }
});

// @route   GET /api/wallet/history
// @desc    Get user's transaction history
// @access  Private
router.get('/history', protect, async (req, res) => {
  try {
    const wallet = await Wallet.findOne({ userId: req.user._id });
    if (!wallet) {
      return res.status(404).json({ success: false, message: 'Wallet not found' });
    }

    // Find all transactions where this wallet is the sender OR receiver
    const transactions = await Transaction.find({
      $or: [{ senderWallet: wallet._id }, { receiverWallet: wallet._id }],
    })
      .populate({
        path: 'senderWallet',
        populate: { path: 'userId', select: 'name email' },
      })
      .populate({
        path: 'receiverWallet',
        populate: { path: 'userId', select: 'name email' },
      })
      .sort({ createdAt: -1 });

    // Format transaction data to make it easy for frontend to render
    const formattedTransactions = transactions.map((t) => {
      const isSender = t.senderWallet && t.senderWallet._id.toString() === wallet._id.toString();
      let flowType = 'in'; // incoming money
      let partnerName = 'Razorpay Deposit';
      let partnerEmail = '';

      if (t.type === 'transfer') {
        if (isSender) {
          flowType = 'out';
          partnerName = t.receiverWallet.userId ? t.receiverWallet.userId.name : 'Unknown User';
          partnerEmail = t.receiverWallet.userId ? t.receiverWallet.userId.email : '';
        } else {
          flowType = 'in';
          partnerName = t.senderWallet.userId ? t.senderWallet.userId.name : 'Unknown User';
          partnerEmail = t.senderWallet.userId ? t.senderWallet.userId.email : '';
        }
      }

      return {
        id: t._id,
        amount: t.amount,
        type: t.type,
        flow: flowType, // 'in' or 'out'
        partner: partnerName,
        partnerEmail: partnerEmail,
        status: t.status,
        description: t.description,
        createdAt: t.createdAt,
      };
    });

    res.json({ success: true, transactions: formattedTransactions });
  } catch (error) {
    console.error('History Fetch Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
