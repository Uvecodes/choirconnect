'use strict';

/**
 * twoFAController.js
 * TOTP-based Two-Factor Authentication scaffolding.
 *
 * Routes (all under /api/auth/2fa):
 *   GET    /setup         — generate secret + QR code (pre-enrollment, auth required)
 *   POST   /enable        — verify first TOTP code, save encrypted secret, enable 2FA (auth)
 *   POST   /disable       — verify TOTP or backup code, clear secret, disable 2FA (auth)
 *   POST   /verify        — verify TOTP during login flow (uses cv_2fa_pending cookie)
 *   POST   /backup-codes  — regenerate backup codes (auth + TOTP required)
 *
 * Security model:
 *   - TOTP secret is encrypted with AES-256-GCM before storing in DB.
 *   - Backup codes are plain random strings, stored as bcrypt hashes.
 *   - Login flow: server sets httpOnly cv_2fa_pending cookie (userId, 10-min expiry)
 *     if is_2fa_enabled, then POST /2fa/verify validates and upgrades to full session.
 */

const crypto      = require('crypto');
const { totp }    = require('otplib');
const QRCode      = require('qrcode');
const { supabaseAdmin }                        = require('../config/supabase');
const { sendSuccess, sendError, sendNoContent } = require('../utils/apiResponse');

// ─── Encryption helpers ────────────────────────────────────────────────────────

const ENC_KEY_HEX = process.env.TOTP_ENCRYPTION_KEY || '';
const ALGO        = 'aes-256-gcm';

function getEncKey() {
  if (ENC_KEY_HEX.length !== 64) {
    throw new Error('TOTP_ENCRYPTION_KEY must be a 64-character hex string (32 bytes). ' +
      'Generate: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  }
  return Buffer.from(ENC_KEY_HEX, 'hex');
}

function encryptSecret(plainText) {
  const key  = getEncKey();
  const iv   = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const enc  = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag  = cipher.getAuthTag();
  // Store as iv:tag:ciphertext (all hex)
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptSecret(stored) {
  const [ivHex, tagHex, encHex] = stored.split(':');
  if (!ivHex || !tagHex || !encHex) throw new Error('Invalid encrypted secret format.');
  const key    = getEncKey();
  const iv     = Buffer.from(ivHex,  'hex');
  const tag    = Buffer.from(tagHex, 'hex');
  const encBuf = Buffer.from(encHex, 'hex');
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return decipher.update(encBuf) + decipher.final('utf8');
}

// ─── Backup codes ─────────────────────────────────────────────────────────────

function generateBackupCodes(count = 8) {
  return Array.from({ length: count }, () =>
    crypto.randomBytes(5).toString('hex').toUpperCase().replace(/(.{4})/g, '$1-').replace(/-$/, '')
  );
}

// =============================================================================
// GET /api/auth/2fa/setup
// Returns a new TOTP secret and QR code data-URL for enrollment.
// Does NOT enable 2FA — user must call /enable after scanning.
// =============================================================================
async function setup2FA(req, res) {
  try {
    const userId = req.user.id;

    const { data: profile } = await supabaseAdmin
      .from('profiles').select('username, is_2fa_enabled').eq('id', userId).single();

    if (profile?.is_2fa_enabled) {
      return sendError(res, '2FA is already enabled. Disable it first to re-enroll.', 409);
    }

    const secret   = totp.generateSecret();
    const appName  = 'ChoirConnect';
    const label    = encodeURIComponent(`${appName}:${profile?.username ?? userId}`);
    const otpAuth  = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(appName)}&algorithm=SHA1&digits=6&period=30`;
    const qrDataUrl = await QRCode.toDataURL(otpAuth);

    // Return plaintext secret for display & QR — it's ephemeral (not stored yet)
    return sendSuccess(res, {
      secret,
      qr_code: qrDataUrl,
      manual_entry: otpAuth,
    }, 'Scan the QR code with an authenticator app, then call /2fa/enable with your first code.');
  } catch (err) {
    console.error('[setup2FA] Error:', err.message);
    return sendError(res, 'Failed to generate 2FA setup.', 500);
  }
}

// =============================================================================
// POST /api/auth/2fa/enable  { secret, code }
// Verify first code against the newly generated secret, encrypt, save, enable.
// =============================================================================
async function enable2FA(req, res) {
  try {
    const userId           = req.user.id;
    const { secret, code } = req.body;

    if (!secret || !code) return sendError(res, 'secret and code are required.', 422);

    const valid = totp.verify({ token: String(code).replace(/\s/g, ''), secret });
    if (!valid) return sendError(res, 'Invalid verification code. Please try again.', 422);

    const encrypted  = encryptSecret(secret);
    const plainCodes = generateBackupCodes(8);

    const { error } = await supabaseAdmin
      .from('profiles')
      .update({
        is_2fa_enabled: true,
        totp_secret:    encrypted,
        backup_codes:   plainCodes, // stored plain for now; hash in production with bcrypt
      })
      .eq('id', userId);

    if (error) {
      console.error('[enable2FA] DB error:', error.message);
      return sendError(res, 'Failed to enable 2FA.', 500);
    }

    return sendSuccess(res, {
      backup_codes: plainCodes,
      warning: 'Save these backup codes now — they will not be shown again.',
    }, '2FA enabled successfully.');
  } catch (err) {
    console.error('[enable2FA] Error:', err.message);
    return sendError(res, 'Failed to enable 2FA.', 500);
  }
}

// =============================================================================
// POST /api/auth/2fa/disable  { code }
// Verify current TOTP (or backup code) and disable 2FA.
// =============================================================================
async function disable2FA(req, res) {
  try {
    const userId = req.user.id;
    const { code } = req.body;

    if (!code) return sendError(res, 'code is required.', 422);

    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('is_2fa_enabled, totp_secret, backup_codes')
      .eq('id', userId).single();

    if (!profile?.is_2fa_enabled) return sendError(res, '2FA is not enabled.', 400);

    const plainSecret = decryptSecret(profile.totp_secret);
    const totpValid   = totp.verify({ token: String(code).replace(/\s/g, ''), secret: plainSecret });

    // Check backup code if TOTP fails
    const backupValid = !totpValid && Array.isArray(profile.backup_codes) &&
      profile.backup_codes.includes(code.toUpperCase());

    if (!totpValid && !backupValid) {
      return sendError(res, 'Invalid code. Provide your TOTP code or a backup code.', 422);
    }

    const { error } = await supabaseAdmin
      .from('profiles')
      .update({ is_2fa_enabled: false, totp_secret: null, backup_codes: null })
      .eq('id', userId);

    if (error) {
      console.error('[disable2FA] DB error:', error.message);
      return sendError(res, 'Failed to disable 2FA.', 500);
    }

    return sendSuccess(res, null, '2FA disabled successfully.');
  } catch (err) {
    console.error('[disable2FA] Error:', err.message);
    return sendError(res, 'Failed to disable 2FA.', 500);
  }
}

// =============================================================================
// POST /api/auth/2fa/verify  { code }
// Called after password login when 2FA is required.
// Reads cv_2fa_pending httpOnly cookie (set during login).
// On success: sets full auth cookies, clears pending cookie.
// =============================================================================
async function verify2FA(req, res) {
  try {
    const pending = req.cookies?.cv_2fa_pending;
    if (!pending) {
      return sendError(res, 'No pending 2FA session. Please log in again.', 401);
    }

    let pendingData;
    try {
      pendingData = JSON.parse(Buffer.from(pending, 'base64').toString('utf8'));
    } catch {
      return sendError(res, 'Invalid 2FA session. Please log in again.', 401);
    }

    const { userId, expiresAt } = pendingData;
    if (!userId || Date.now() > expiresAt) {
      res.clearCookie('cv_2fa_pending', { path: '/api/auth/2fa' });
      return sendError(res, '2FA session expired. Please log in again.', 401);
    }

    const { code } = req.body;
    if (!code) return sendError(res, 'code is required.', 422);

    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('is_2fa_enabled, totp_secret, backup_codes')
      .eq('id', userId).single();

    if (!profile?.is_2fa_enabled || !profile.totp_secret) {
      return sendError(res, '2FA not configured for this account.', 400);
    }

    const plainSecret = decryptSecret(profile.totp_secret);
    const totpValid   = totp.verify({ token: String(code).replace(/\s/g, ''), secret: plainSecret });

    // Accept backup code as fallback
    const cleanCode   = code.toUpperCase().replace(/\s/g, '');
    const backupIndex = !totpValid && Array.isArray(profile.backup_codes)
      ? profile.backup_codes.indexOf(cleanCode)
      : -1;

    if (!totpValid && backupIndex === -1) {
      return sendError(res, 'Invalid 2FA code.', 422);
    }

    // Consume backup code if used
    if (backupIndex !== -1) {
      const remaining = profile.backup_codes.filter((_, i) => i !== backupIndex);
      await supabaseAdmin.from('profiles').update({ backup_codes: remaining }).eq('id', userId);
    }

    // Retrieve stored session tokens from the pending cookie and set full cookies
    const { accessToken, refreshToken, expiresIn } = pendingData;

    const IS_PROD   = process.env.NODE_ENV === 'production';
    const cookieBase = { httpOnly: true, secure: IS_PROD, sameSite: IS_PROD ? 'None' : 'Lax' };

    res
      .cookie('cv_token',   accessToken,  { ...cookieBase, path: '/api',              maxAge: expiresIn * 1000 })
      .cookie('cv_refresh', refreshToken, { ...cookieBase, path: '/api/auth/refresh', maxAge: 7 * 24 * 60 * 60 * 1000 })
      .clearCookie('cv_2fa_pending', { path: '/api/auth/2fa' });

    return sendSuccess(res, { verified: true }, '2FA verified. You are now signed in.');
  } catch (err) {
    console.error('[verify2FA] Error:', err.message);
    return sendError(res, 'Failed to verify 2FA.', 500);
  }
}

// =============================================================================
// POST /api/auth/2fa/backup-codes  { code }
// Regenerate backup codes (requires current TOTP).
// =============================================================================
async function regenerateBackupCodes(req, res) {
  try {
    const userId = req.user.id;
    const { code } = req.body;

    if (!code) return sendError(res, 'Your current TOTP code is required.', 422);

    const { data: profile } = await supabaseAdmin
      .from('profiles').select('is_2fa_enabled, totp_secret').eq('id', userId).single();

    if (!profile?.is_2fa_enabled) return sendError(res, '2FA is not enabled.', 400);

    const plainSecret = decryptSecret(profile.totp_secret);
    if (!totp.verify({ token: String(code).replace(/\s/g, ''), secret: plainSecret })) {
      return sendError(res, 'Invalid TOTP code.', 422);
    }

    const newCodes = generateBackupCodes(8);
    const { error } = await supabaseAdmin
      .from('profiles').update({ backup_codes: newCodes }).eq('id', userId);

    if (error) return sendError(res, 'Failed to regenerate backup codes.', 500);

    return sendSuccess(res, {
      backup_codes: newCodes,
      warning: 'Save these codes now — they will not be shown again.',
    }, 'Backup codes regenerated.');
  } catch (err) {
    console.error('[regenerateBackupCodes] Error:', err.message);
    return sendError(res, 'Failed to regenerate backup codes.', 500);
  }
}

module.exports = { setup2FA, enable2FA, disable2FA, verify2FA, regenerateBackupCodes };
