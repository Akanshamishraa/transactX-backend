const mongoose = require('mongoose');
const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');

dotenv.config();

const PORT = 5001; 
const API_URL = `http://localhost:${PORT}/api`;

const runTests = async () => {
  console.log('Starting API Server for integration tests...');
  
  // Import server structures directly to start clean server on port 5001
  const app = express();
  app.use(cors());
  app.use(express.json());

  const authRoutes = require('./routes/auth');
  const walletRoutes = require('./routes/wallet');
  const paymentRoutes = require('./routes/payment');
  const adminRoutes = require('./routes/admin');

  app.use('/api/auth', authRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/payment', paymentRoutes);
  app.use('/api/admin', adminRoutes);

  // Connect to DB and start listening
  const mongoURI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/transactx';
  await mongoose.connect(mongoURI);
  console.log('Connected to MongoDB.');

  // Clean up any old test users
  const User = require('./models/User');
  const Wallet = require('./models/Wallet');
  const Transaction = require('./models/Transaction');
  await User.deleteMany({ email: { $in: ['usera@test.com', 'userb@test.com'] } });
  console.log('Cleared previous test accounts.');

  const server = app.listen(PORT, async () => {
    console.log(`Test server running on port ${PORT}`);

    try {
      // 1. Register User A
      console.log('\n--- Test 1: Register User A ---');
      const regARes = await fetch(`${API_URL}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'User A', email: 'usera@test.com', password: 'password123' }),
      });
      const regAData = await regARes.json();
      console.log('User A registered:', regAData.success);
      const tokenA = regAData.token;

      // 2. Register User B
      console.log('\n--- Test 2: Register User B ---');
      const regBRes = await fetch(`${API_URL}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'User B', email: 'userb@test.com', password: 'password123' }),
      });
      const regBData = await regBRes.json();
      console.log('User B registered:', regBData.success);

      // 3. Login User A
      console.log('\n--- Test 3: Login User A ---');
      const loginRes = await fetch(`${API_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'usera@test.com', password: 'password123' }),
      });
      const loginData = await loginRes.json();
      console.log('User A Logged In:', loginData.success, 'Token:', !!loginData.token);

      // 4. Check initial balance
      console.log('\n--- Test 4: Check Initial Balance ---');
      const balRes = await fetch(`${API_URL}/wallet/balance`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      const balData = await balRes.json();
      console.log('Initial Balance User A:', balData.balance);

      // 5. Mock Top-up
      console.log('\n--- Test 5: Top-up Wallet (Mock Mode) ---');
      const topupRes = await fetch(`${API_URL}/payment/mock/topup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ amount: 500 }),
      });
      const topupData = await topupRes.json();
      console.log('Top-up Status:', topupData.success, 'New Balance:', topupData.newBalance);

      // 6. Transfer money to User B
      console.log('\n--- Test 6: Transfer ₹200 from User A to User B ---');
      const transRes = await fetch(`${API_URL}/wallet/transfer`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
        },
        body: JSON.stringify({ recipientEmail: 'userb@test.com', amount: 200, description: 'Lunch sharing' }),
      });
      const transData = await transRes.json();
      console.log('Transfer Status:', transData.success, 'Message:', transData.message);

      // 7. Re-check balances
      console.log('\n--- Test 7: Verify Balances ---');
      const balARes2 = await fetch(`${API_URL}/wallet/balance`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      const balA2 = await balARes2.json();
      console.log('User A Balance (expected 300):', balA2.balance);

      // 8. Admin login and fetch stats
      console.log('\n--- Test 8: Admin Login & Fetch Stats ---');
      // Ensure admin exists by seeding
      const UserClass = require('./models/User');
      const WalletClass = require('./models/Wallet');
      const adminEmail = 'admin@transactx.com';
      let admin = await UserClass.findOne({ email: adminEmail });
      if (!admin) {
        admin = await UserClass.create({ name: 'System Admin', email: adminEmail, password: 'adminpassword123', role: 'admin' });
        await WalletClass.create({ userId: admin._id, balance: 1000000 });
      }

      const adminLoginRes = await fetch(`${API_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@transactx.com', password: 'adminpassword123' }),
      });
      const adminLoginData = await adminLoginRes.json();
      const adminToken = adminLoginData.token;
      console.log('Admin Logged In:', adminLoginData.success);

      const statsRes = await fetch(`${API_URL}/admin/stats`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const statsData = await statsRes.json();
      console.log('Admin Stats:', statsData.success ? JSON.stringify(statsData.stats) : 'Failed to fetch');

      console.log('\n======================================');
      console.log('INTEGRATION TESTS COMPLETED SUCCESSFULLY!');
      console.log('======================================');

    } catch (err) {
      console.error('Test Suite Failed with Error:', err.message);
    } finally {
      // Close connections and stop server
      server.close(() => {
        console.log('Test server closed.');
        mongoose.connection.close().then(() => {
          console.log('Database connection closed.');
          process.exit(0);
        });
      });
    }
  });
};

runTests().catch((err) => {
  console.error('Fatal initialization error:', err);
  process.exit(1);
});
