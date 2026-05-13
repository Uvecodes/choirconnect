'use strict';

/**
 * Reusable Joi validation middleware for ChoirVault API.
 * Rejects unknown fields. All strings: trim(), max length, strip dangerous chars.
 */

const Joi = require('joi');
const { sendError } = require('../utils/apiResponse');

// =============================================================================
// STRING SANITIZATION (strip dangerous characters for all string inputs)
// =============================================================================

const DANGEROUS_PATTERN = /[\0<>"'`;=\\]|javascript:|vbscript:|data:/gi;

function sanitizeString(str) {
  if (typeof str !== 'string') return str;
  return str
    .trim()
    .replace(/<[^>]*>/g, '')   // strip HTML tags
    .replace(/\0/g, '')        // strip null bytes
    .replace(DANGEROUS_PATTERN, '');
}

// Base string rule: trim, max lengths, pattern for safe chars where needed
const safeString = (maxLen) =>
  Joi.string()
    .trim()
    .max(maxLen)
    .custom((v) => (v ? sanitizeString(v) : v), 'sanitize');

// =============================================================================
// SCHEMAS
// =============================================================================

const USERNAME_RULE = Joi.string()
  .pattern(/^[a-zA-Z0-9_]+$/)
  .min(3)
  .max(30)
  .trim()
  .messages({
    'string.pattern.base': 'Username may only contain letters, numbers, and underscores.',
    'string.min': 'Username must be at least 3 characters.',
    'string.max': 'Username must be 30 characters or fewer.',
  });

const registerSchema = Joi.object({
  email:    safeString(254).email({ tlds: { allow: false } }).lowercase().required(),
  password: Joi.string().min(8).max(72).required()
    .messages({ 'string.min': 'Password must be at least 8 characters.', 'string.max': 'Password must be 72 characters or fewer.' }),
  username: USERNAME_RULE.required(),
  full_name: safeString(100).min(1).required()
    .messages({ 'string.min': 'Full name is required.' }),
}).unknown(false);

const loginSchema = Joi.object({
  email:    safeString(254).email({ tlds: { allow: false } }).lowercase().required(),
  password: Joi.string().required(),
}).unknown(false);

const VOICE_TYPES = ['SATB', 'SSA', 'TTB', 'SSAA', 'Unison', 'Other'];
const GENRES      = ['Gospel', 'Classical', 'Contemporary', 'Hymn', 'Afrobeats', 'Other'];
const OCCASIONS   = ['Christmas', 'Easter', 'General', 'Funeral', 'Wedding', 'Other'];

const uploadScriptSchema = Joi.object({
  title:       safeString(255).min(1).required().messages({ 'string.empty': 'Title is required.' }),
  description: safeString(2000).allow('', null).optional(),
  composer:    safeString(100).allow('', null).optional(),
  arranger:    safeString(100).allow('', null).optional(),
  voice_type:  Joi.string().valid(...VOICE_TYPES).required()
    .messages({ 'any.only': `voice_type must be one of: ${VOICE_TYPES.join(', ')}.` }),
  genre:       Joi.string().valid(...GENRES).required()
    .messages({ 'any.only': `genre must be one of: ${GENRES.join(', ')}.` }),
  occasion:    Joi.string().valid(...OCCASIONS).required()
    .messages({ 'any.only': `occasion must be one of: ${OCCASIONS.join(', ')}.` }),
  language:    safeString(50).min(1).default('English').optional(),
}).unknown(false);

const updateScriptSchema = Joi.object({
  title:        safeString(255).min(1).optional(),
  description:  safeString(2000).allow('', null).optional(),
  composer:     safeString(100).allow('', null).optional(),
  arranger:     safeString(100).allow('', null).optional(),
  voice_type:   Joi.string().valid(...VOICE_TYPES).optional(),
  genre:        Joi.string().valid(...GENRES).optional(),
  occasion:     Joi.string().valid(...OCCASIONS).optional(),
  language:     safeString(50).min(1).optional(),
  is_published: Joi.boolean().optional(),
}).min(1).unknown(false)
  .messages({ 'object.min': 'At least one field must be provided.' });

// =============================================================================
// MIDDLEWARE FACTORY
// =============================================================================

/**
 * Returns Express middleware that validates req.body against the given schema.
 * On failure: returns status (default 422) with message. Use onErrorStatus: 401 for login to avoid enumeration.
 * On success: assigns validated (and sanitized) value to req.validated.
 *
 * @param {Joi.Schema} schema
 * @param {{ onErrorStatus?: number; onErrorMessage?: string }} [opts]
 */
function validateBody(schema, opts = {}) {
  const status = opts.onErrorStatus ?? 422;
  const message = opts.onErrorMessage ?? null;
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, {
      abortEarly: false,
    });

    if (error) {
      const msg = message || error.details.map((d) => d.message).join(' | ');
      return sendError(res, msg, status);
    }

    req.validated = value;
    next();
  };
}

/**
 * Validates req.query against a schema.
 */
function validateQuery(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.query, {
      abortEarly: false,
    });

    if (error) {
      const messages = error.details.map((d) => d.message).join(' | ');
      return sendError(res, messages, 422);
    }

    req.validatedQuery = value;
    next();
  };
}

const forgotPasswordSchema = Joi.object({
  email: safeString(254).email({ tlds: { allow: false } }).lowercase().required(),
}).unknown(false);

const resetPasswordSchema = Joi.object({
  token:    Joi.string().min(1).required(),
  // 'type' is extracted from the URL hash by the frontend (#type=recovery).
  // Requiring it server-side means a regular session token alone cannot reach
  // the password-update logic — the caller must explicitly supply 'recovery'.
  type:     Joi.string().valid('recovery').required()
    .messages({ 'any.only': 'Invalid reset link. Please request a new password reset.' }),
  password: Joi.string().min(8).max(72).required()
    .messages({ 'string.min': 'Password must be at least 8 characters.', 'string.max': 'Password must be 72 characters or fewer.' }),
}).unknown(false);

const commentSchema = Joi.object({
  body: safeString(1000).min(1).required()
    .messages({
      'string.empty': 'Comment cannot be empty.',
      'string.min':   'Comment cannot be empty.',
      'string.max':   'Comment must be 1000 characters or fewer.',
    }),
}).unknown(false);

const ratingSchema = Joi.object({
  score: Joi.number().integer().min(1).max(5).required()
    .messages({
      'number.base': 'Score must be a number.',
      'number.min':  'Score must be between 1 and 5.',
      'number.max':  'Score must be between 1 and 5.',
    }),
}).unknown(false);

const reviewSchema = Joi.object({
  score: Joi.number().integer().min(1).max(5).required()
    .messages({
      'number.base': 'Score must be a number between 1 and 5.',
      'number.min':  'Score must be between 1 and 5.',
      'number.max':  'Score must be between 1 and 5.',
    }),
  body: safeString(2000).min(10).required()
    .messages({
      'string.empty': 'Review body is required.',
      'string.min':   'Review must be at least 10 characters.',
      'string.max':   'Review must be 2000 characters or fewer.',
    }),
}).unknown(false);

module.exports = {
  validateBody,
  validateQuery,
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  uploadScriptSchema,
  updateScriptSchema,
  commentSchema,
  ratingSchema,
  reviewSchema,
  sanitizeString,
};
