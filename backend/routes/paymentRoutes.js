'use strict';

const express        = require('express');
const rateLimit      = require('express-rate-limit');
const authMiddleware = require('../middleware/authMiddleware');
const {
  initiatePayment,
  handleWebhook,
  getSubscriptionStatus,
  cancelSubscription,
} = require('../controllers/paymentController');

const router = express.Router();

// Rate limit payment initiation (prevent spam)
const initiateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many payment requests. Please wait before trying again.' },
});

// Webhook is public (verified by Flutterwave signature, not auth cookie)
// IMPORTANT: must come before authMiddleware is applied to the router
router.post('/webhook', express.json(), handleWebhook);

// Protected routes
router.post('/initiate', authMiddleware, initiateLimiter, initiatePayment);
router.get('/status',    authMiddleware, getSubscriptionStatus);
router.post('/cancel',   authMiddleware, cancelSubscription);

module.exports = router;
