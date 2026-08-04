const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');
const User = require('./models/User');
const Wallet = require('./models/Wallet');


dotenv.config();

const app = express();

// Middleware
app.use(cors());
app.use(express.json());


const connectDB = async () => {
  const mongoURI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/transactx';
  try {
    await mongoose.connect(mongoURI);
    console.log('MongoDB Connected successfully.');
    
    await seedAdminUser();
  } catch (error) {
    console.error('MongoDB Connection Error:', error.message);
    process.exit(1);
  }
};

// Seed default Admin user
const seedAdminUser = async () => {
  try {
    const adminEmail = 'admin@transactx.com';
    const adminExists = await User.findOne({ email: adminEmail });
    
    if (!adminExists) {
      console.log('No admin account found. Seeding default Admin user...');
      const admin = await User.create({
        name: 'System Admin',
        email: adminEmail,
        password: 'adminpassword123', 
        role: 'admin',
      });
      
      // Seed wallet for admin 
      await Wallet.create({
        userId: admin._id,
        balance: 1000000, 
      });
      console.log('Default Admin seeded successfully:');
      console.log(`Email: ${adminEmail}`);
      console.log('Password: adminpassword123');
     
    }
  } catch (error) {
    console.error('Error seeding admin user:', error.message);
  }
};

// Import Routes
const authRoutes = require('./routes/auth');
const walletRoutes = require('./routes/wallet');
const paymentRoutes = require('./routes/payment');
const adminRoutes = require('./routes/admin');

// Map Routes
app.use('/api/auth', authRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/payment', paymentRoutes);
app.use('/api/admin', adminRoutes);

// Root Route
app.get('/', (req, res) => {
  res.json({ message: 'Welcome to TransactX API Server' });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({
    success: false,
    message: err.message || 'Internal Server Error',
  });
});

// Listen Server
const PORT = process.env.PORT || 5000;
connectDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
});
