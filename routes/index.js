import express from 'express';
import facebookRoutes from './facebookRoutes.js';
import customerRoutes from './customerRoutes.js';
import messageRoutes from './messageRoutes.js';
import autoOptInRoutes from './autoOptInRoutes.js';
import autoReminderRoutes from './autoReminderRoutes.js';
import uploadRoutes from './uploadRoutes.js';
import authRoutes from './authRoutes.js';
import adminRoutes from './adminRoutes.js';
import analyticsRoutes from './analyticsRoutes.js';
import templateRoutes from './templateRoutes.js';
import webhookVerificationMiddleware from '../middleware/webhookVerificationMiddleware.js';

const router = express.Router();

// ========================= Public Routes ============================
router.use('/api/auth', authRoutes);

// مسارات ويب هوك فيسبوك (للتحقق واستلام الأحداث)
router.use('/webhook', webhookVerificationMiddleware, facebookRoutes);

// ========================= Protected Routes ============================
router.use('/api/facebook', [
  facebookRoutes,
  customerRoutes, 
  messageRoutes, 
  autoOptInRoutes,
  autoReminderRoutes,
  uploadRoutes,
  adminRoutes,
  analyticsRoutes,
  templateRoutes
]);

export default router; 