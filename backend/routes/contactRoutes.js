'use strict';

const express = require('express');
const Joi     = require('joi');
const rateLimit = require('express-rate-limit');
const { sendSuccess, sendError } = require('../utils/apiResponse');

const router = express.Router();

const contactLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,  // 1 hour
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many messages sent. Please try again later.' },
});

const VALID_SUBJECTS = ['general', 'bug', 'feature', 'script', 'partnership', 'other'];

const schema = Joi.object({
  name:    Joi.string().trim().min(2).max(100).required(),
  email:   Joi.string().email().max(254).required(),
  subject: Joi.string().valid(...VALID_SUBJECTS).required(),
  message: Joi.string().trim().min(10).max(2000).required(),
});

function sanitize(str) {
  return typeof str === 'string'
    ? str.trim().replace(/<[^>]*>/g, '').replace(/\0/g, '')
    : str;
}

router.post('/', contactLimiter, async (req, res) => {
  try {
    const { error, value } = schema.validate(req.body, { abortEarly: false, stripUnknown: true });

    if (error) {
      const msg = error.details.map((d) => d.message).join(' | ');
      return sendError(res, msg, 422);
    }

    const entry = {
      name:    sanitize(value.name),
      email:   sanitize(value.email),
      subject: value.subject,
      message: sanitize(value.message),
    };

    console.log('[contact] New message received:', {
      name:    entry.name,
      email:   entry.email,
      subject: entry.subject,
      length:  entry.message.length,
    });

    return sendSuccess(res, null, 'Message received. We will get back to you soon.');
  } catch (err) {
    console.error('[contact] Unexpected error:', err);
    return sendError(res, 'Failed to send message. Please try again.', 500);
  }
});

module.exports = router;
