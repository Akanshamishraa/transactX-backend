const express = require('express');
const User = require('../models/User');
const Wallet = require('../models/Wallet');
const Transaction = require('../models/Transaction');
const { protect, isAdmin } = require('../middleware/auth');

const router = express.Router();

// @route   GET /api/admin/stats
// @desc    Get overall system statistics
// @access  Private/Admin
router.get('/stats', protect, isAdmin, async (req, res) => {
  try {
    const totalUsers = await User.countDocuments({ role: 'user' });
    const activeUsers = await User.countDocuments({ role: 'user', isActive: true });
    
    // Aggregation for wallet totals
    const walletStats = await Wallet.aggregate([
      {
        $group: {
          _id: null,
          totalSystemBalance: { $sum: '$balance' },
        },
      },
    ]);
    const totalBalance = walletStats.length > 0 ? walletStats[0].totalSystemBalance : 0;

    // Transaction volume stats
    const transactions = await Transaction.find({ status: 'completed' });
    const totalTxCount = transactions.length;
    
    let totalVolumeTransferred = 0;
    let totalVolumeDeposited = 0;

    transactions.forEach(t => {
      if (t.type === 'transfer') {
        totalVolumeTransferred += t.amount;
      } else if (t.type === 'deposit') {
        totalVolumeDeposited += t.amount;
      }
    });

    res.json({
      success: true,
      stats: {
        totalUsers,
        activeUsers,
        totalBalance,
        totalTxCount,
        totalVolumeTransferred,
        totalVolumeDeposited
      }
    });
  } catch (error) {
    console.error('Admin Stats Fetch Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// @route   GET /api/admin/users
// @desc    Get all users list with their wallet balances
// @access  Private/Admin
router.get('/users', protect, isAdmin, async (req, res) => {
  try {
    // Find all users (except currently logged in admin)
    const users = await User.find({ _id: { $ne: req.user._id } }).select('-password').sort({ createdAt: -1 });
    
    // Fetch wallet for each user to get balance
    const usersWithBalances = await Promise.all(
      users.map(async (u) => {
        const wallet = await Wallet.findOne({ userId: u._id });
        return {
          id: u._id,
          name: u.name,
          email: u.email,
          role: u.role,
          isActive: u.isActive,
          createdAt: u.createdAt,
          balance: wallet ? wallet.balance : 0,
        };
      })
    );

    res.json({ success: true, users: usersWithBalances });
  } catch (error) {
    console.error('Admin Users Fetch Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// @route   GET /api/admin/transactions
// @desc    Get master ledger of all system transactions
// @access  Private/Admin
router.get('/transactions', protect, isAdmin, async (req, res) => {
  try {
    const transactions = await Transaction.find()
      .populate({
        path: 'senderWallet',
        populate: { path: 'userId', select: 'name email' },
      })
      .populate({
        path: 'receiverWallet',
        populate: { path: 'userId', select: 'name email' },
      })
      .sort({ createdAt: -1 });

    res.json({ success: true, transactions });
  } catch (error) {
    console.error('Admin Master Ledger Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

// @route   PUT /api/admin/user/:id/toggle-status
// @desc    Deactivate or Activate user wallet and account access
// @access  Private/Admin
router.put('/user/:id/toggle-status', protect, isAdmin, async (req, res) => {
  const userId = req.params.id;

  try {
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (user.role === 'admin') {
      return res.status(400).json({ success: false, message: 'Cannot deactivate another Admin account' });
    }

    // Toggle active status
    user.isActive = !user.isActive;
    await user.save();

    res.json({
      success: true,
      message: `User account has been successfully ${user.isActive ? 'activated' : 'deactivated'}`,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        isActive: user.isActive,
      },
    });
  } catch (error) {
    console.error('Admin Toggle User Status Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
});

module.exports = router;
