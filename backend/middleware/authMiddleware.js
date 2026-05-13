'use strict';

const { supabaseAdmin } = require('../config/supabase');
const { sendError } = require('../utils/apiResponse');

/**
 * Verifies the caller's Supabase JWT.
 *
 * Token resolution order:
 *   1. httpOnly cookie  cv_token  (browser clients — preferred)
 *   2. Authorization: Bearer <token>  (API clients, curl, mobile)
 *
 * On success: attaches decoded user to req.user and raw JWT to req.authToken,
 *             then calls next().
 * On failure: returns 401 immediately.
 */
async function authMiddleware(req, res, next) {
  try {
    // Prefer the httpOnly cookie; fall back to Authorization header for non-browser clients.
    let token = req.cookies?.cv_token ?? null;

    if (!token) {
      const authHeader = req.headers['authorization'];
      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.slice(7).trim();
      }
    }

    if (!token) {
      return sendError(res, 'Not authenticated.', 401);
    }

    // getUser() validates signature AND expiry against Supabase Auth,
    // and also checks token revocation — unlike local jwt.verify().
    const { data, error } = await supabaseAdmin.auth.getUser(token);

    if (error || !data?.user) {
      const isExpired =
        error?.message?.toLowerCase().includes('expired') ||
        error?.message?.toLowerCase().includes('token is expired');

      return sendError(
        res,
        isExpired ? 'Session expired. Please log in again.' : 'Invalid or unauthorized token.',
        401
      );
    }

    req.user      = data.user;
    req.authToken = token;   // raw JWT — used by logout/changePassword for session revocation

    next();
  } catch (err) {
    console.error('[authMiddleware] Unexpected error:', err.message);
    return sendError(res, 'Authentication failed.', 401);
  }
}

/**
 * Optional authentication — attaches req.user if a valid token is present,
 * but does NOT reject unauthenticated requests. Used for public endpoints
 * that return extra data when the caller is logged in (e.g. userScore on ratings).
 */
async function optionalAuth(req, res, next) {
  try {
    let token = req.cookies?.cv_token ?? null;

    if (!token) {
      const authHeader = req.headers['authorization'];
      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.slice(7).trim();
      }
    }

    if (!token) return next(); // anonymous — just continue

    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!error && data?.user) {
      req.user      = data.user;
      req.authToken = token;
    }
    // Invalid / expired token: silently ignore and continue unauthenticated
    next();
  } catch {
    next(); // never block the request
  }
}

/**
 * Requires the authenticated user to be an admin (profiles.is_admin = true).
 * Must be used AFTER authMiddleware — relies on req.user being set.
 */
async function requireAdmin(req, res, next) {
  try {
    const { data: profile, error } = await supabaseAdmin
      .from('profiles')
      .select('is_admin')
      .eq('id', req.user.id)
      .single();

    if (error || !profile?.is_admin) {
      return sendError(res, 'Forbidden.', 403);
    }

    next();
  } catch (err) {
    console.error('[requireAdmin] Unexpected error:', err.message);
    return sendError(res, 'Forbidden.', 403);
  }
}

module.exports = authMiddleware;
module.exports.optionalAuth = optionalAuth;
module.exports.requireAdmin = requireAdmin;
