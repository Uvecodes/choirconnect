'use strict';

const express        = require('express');
const rateLimit      = require('express-rate-limit');
const authMiddleware = require('../middleware/authMiddleware');
const {
  setup2FA,
  enable2FA,
  disable2FA,
  verify2FA,
  regenerateBackupCodes,
} = require('../controllers/twoFAController');

const router = express.Router();

// Strict rate limiter for 2FA verify attempts (brute-force protection)
const verifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many 2FA attempts. Please wait before trying again.' },
});

// Mounted at /api/auth/2fa by index.js

// Setup: generate secret + QR (requires existing session)
router.get('/setup', authMiddleware, setup2FA);

// Enable: verify first TOTP code, persist encrypted secret
router.post('/enable', authMiddleware, enable2FA);

// Disable: verify TOTP or backup code, clear secret
router.post('/disable', authMiddleware, disable2FA);

// Verify: called during login when 2FA is required (no full auth yet — uses cv_2fa_pending cookie)
router.post('/verify', verifyLimiter, verify2FA);

// Regenerate backup codes (requires active 2FA + current TOTP)
router.post('/backup-codes', authMiddleware, regenerateBackupCodes);

module.exports = router;
