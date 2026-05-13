'use strict';

/**
 * Standardized API response helpers.
 *
 * All responses follow the shape:
 *   { success: boolean, message: string, data?: any, error?: any }
 */

/**
 * Send a success response.
 * @param {import('express').Response} res
 * @param {any}    data    - Payload to return
 * @param {string} message - Human-readable success message
 * @param {number} status  - HTTP status code (default 200)
 */
function sendSuccess(res, data = null, message = 'Success', status = 200) {
  return res.status(status).json({
    success: true,
    message,
    data,
  });
}

/**
 * Send an error response.
 * Stack traces are only included when explicitly passed (dev mode only).
 *
 * @param {import('express').Response} res
 * @param {string} message - Human-readable error message
 * @param {number} status  - HTTP status code (default 500)
 * @param {string} [stack] - Stack trace (omit in production)
 */
function sendError(res, message = 'Internal server error', status = 500, stack) {
  const body = { success: false, message };
  if (stack) body.error = stack; // only present in dev
  return res.status(status).json(body);
}

/**
 * Send a 201 Created response.
 * Convenience wrapper around sendSuccess.
 */
function sendCreated(res, data = null, message = 'Created successfully') {
  return sendSuccess(res, data, message, 201);
}

/**
 * Send a 204 No Content response (e.g. after a DELETE).
 */
function sendNoContent(res) {
  return res.status(204).send();
}

module.exports = { sendSuccess, sendError, sendCreated, sendNoContent };
