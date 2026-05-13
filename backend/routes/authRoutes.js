'use strict';

const express        = require('express');
const rateLimit      = require('express-rate-limit');
const authMiddleware = require('../middleware/authMiddleware');
const { validateBody, registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } = require('../middleware/validate');
const {
  register,
  login,
  logout,
  refreshToken,
  getMe,
  updateProfile,
  checkUsername,
  uploadAvatarRoute,
  changePassword,
  deleteAccount,
  forgotPassword,
  resetPassword,
} = require('../controllers/authController');

const router = express.Router();

// =============================================================================
// PER-ROUTE RATE LIMITERS
// These stack on top of the global limiter already applied in index.js.
// =============================================================================

// 5 registrations per hour per IP — discourages bulk account creation
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,  // 1 hour
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  message: {
    success: false,
    message: 'Too many registration attempts from this IP. Please try again in an hour.',
  },
});

// 10 auth attempts per 15 minutes per IP — brute-force protection with exponential backoff message
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: false,
  message: {
    success: false,
    message: 'Too many attempts. Please wait before trying again. Repeated attempts may extend the lockout period.',
  },
});

// 30 checks per minute — enough for debounced real-time username availability checks
// (a user typing ~60 wpm can generate ~1 check every 500 ms = 120/min max — cap at 30
//  to tolerate normal use while preventing scraping of the username namespace)
const checkUsernameLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests. Please slow down.',
  },
});

// =============================================================================
// ROUTES
// =============================================================================

// 5 reset requests per hour per IP — prevents abuse of reset email sending
const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,  // 1 hour
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many password reset requests. Please wait before trying again.',
  },
});

// 10 reset attempts per hour per IP
const resetPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,  // 1 hour
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many password reset attempts. Please try again later.',
  },
});

// 60 refresh calls per 15 min per IP — generous to accommodate normal tab usage
// without allowing refresh-token-stuffing attacks
const refreshLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many refresh attempts. Please slow down.' },
});

// Public routes (with dedicated rate limiters)
router.get( '/check-username',   checkUsernameLimiter, checkUsername);
router.post('/register',         registerLimiter, authLimiter, validateBody(registerSchema), register);
router.post('/login',            authLimiter, validateBody(loginSchema, { onErrorStatus: 401, onErrorMessage: 'Invalid credentials.' }), login);
router.post('/refresh',          refreshLimiter, refreshToken);
router.post('/forgot-password',  forgotPasswordLimiter, validateBody(forgotPasswordSchema), forgotPassword);
router.post('/reset-password',   resetPasswordLimiter, validateBody(resetPasswordSchema), resetPassword);

// Protected routes (JWT required)
router.post('/logout',  authMiddleware, logout);
router.get( '/me',      authMiddleware, getMe);
router.put( '/profile', authMiddleware, updateProfile);
router.post('/avatar',   authMiddleware, uploadAvatarRoute);
router.put( '/password', authMiddleware, changePassword);
router.delete('/account', authMiddleware, deleteAccount);

module.exports = router;
