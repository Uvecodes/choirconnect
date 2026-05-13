'use strict';

const Joi = require('joi');
const { supabase, supabaseAdmin } = require('../config/supabase');
const { sendSuccess, sendError, sendCreated } = require('../utils/apiResponse');
const { uploadAvatar, deleteFile } = require('../services/storageService');

// =============================================================================
// COOKIE HELPERS
// Access token:  cv_token   — Path=/api      (sent on every authenticated call)
// Refresh token: cv_refresh — Path=/api/auth/refresh  (scoped to one endpoint)
//
// SameSite strategy:
//   development  → Lax  (no Secure requirement; works on http://localhost)
//   production   → None + Secure  (cross-origin setup: frontend on CDN, API on server)
// =============================================================================

const _IS_PROD = process.env.NODE_ENV === 'production';

function _cookieOpts(path = '/api') {
  return {
    httpOnly: true,
    secure:   _IS_PROD,
    sameSite: _IS_PROD ? 'none' : 'lax',
    path,
  };
}

function setAuthCookies(res, session) {
  res.cookie('cv_token',   session.access_token,  _cookieOpts('/api'));
  res.cookie('cv_refresh', session.refresh_token, _cookieOpts('/api/auth/refresh'));
}

function clearAuthCookies(res) {
  res.clearCookie('cv_token',   _cookieOpts('/api'));
  res.clearCookie('cv_refresh', _cookieOpts('/api/auth/refresh'));
}

// =============================================================================
// JWT PAYLOAD DECODER
// Decodes the payload of a Supabase JWT without verifying the signature.
// Signature verification is done by supabase.auth.getUser() — this is only
// used to inspect claims (e.g. amr) before passing the token to Supabase.
// =============================================================================

function decodeJwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    // base64url → base64 → JSON
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

// =============================================================================
// IMAGE MAGIC BYTE VERIFIER
// Ensures the decoded image buffer actually starts with the correct byte
// signature for the declared MIME type — prevents fake data-URL prefixes.
// WebP: bytes 0-3 = RIFF, bytes 8-11 = WEBP
// =============================================================================

function verifyImageMagicBytes(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  switch (mimeType) {
    case 'image/jpeg':
    case 'image/jpg':
      return buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF;
    case 'image/png':
      return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
    case 'image/webp':
      return (
        buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
        buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
      );
    default:
      return false;
  }
}

// =============================================================================
// SANITIZATION
// Strips HTML tags and null bytes from string inputs to prevent stored XSS.
// Applied after Joi validation so types are guaranteed to be strings.
// =============================================================================

function sanitize(str) {
  if (typeof str !== 'string') return str;
  return str
    .trim()
    .replace(/<[^>]*>/g, '')   // strip HTML tags
    .replace(/\0/g, '');       // strip null bytes
}

// =============================================================================
// JOI SCHEMAS
// =============================================================================

const USERNAME_RULE = Joi.string()
  .pattern(/^[a-zA-Z0-9_]+$/)
  .min(3)
  .max(30)
  .messages({
    'string.pattern.base': 'Username may only contain letters, numbers, and underscores.',
    'string.min': 'Username must be at least 3 characters.',
    'string.max': 'Username must be 30 characters or fewer.',
  });

const updateProfileSchema = Joi.object({
  username:   USERNAME_RULE.optional(),
  full_name:  Joi.string().min(1).max(100).trim().optional(),
  bio:        Joi.string().max(500).allow('', null).optional(),
  avatar_url: Joi.string().uri({ scheme: ['http', 'https'] }).max(2048).allow('', null).optional(),
})
  .min(1)
  .messages({ 'object.min': 'At least one field must be provided.' });

// =============================================================================
// RESPONSE SHAPER
// Whitelists exactly which fields leave the server — never password hashes,
// Supabase internal metadata, raw_app_meta_data, identities, etc.
// =============================================================================

function safeProfile(profile, authUser = null) {
  const out = {
    id:         profile.id,
    username:   profile.username   ?? null,
    full_name:  profile.full_name  ?? null,
    avatar_url: profile.avatar_url ?? null,
    bio:        profile.bio        ?? null,
    is_admin:   profile.is_admin   ?? false,
    created_at: profile.created_at,
  };

  if (authUser) {
    out.email              = authUser.email;
    out.email_confirmed_at = authUser.email_confirmed_at ?? null;
  }

  return out;
}


// =============================================================================
// CONTROLLERS
// =============================================================================

// ─── POST /api/auth/register ─────────────────────────────────────────────────
async function register(req, res) {
  try {
    const value = req.validated;
    const email     = value.email;
    const password  = value.password;
    const username  = sanitize(value.username).toLowerCase();
    const full_name = sanitize(value.full_name);

    // 2. Check username uniqueness BEFORE creating the auth user.
    //    This avoids orphaned auth.users rows if the username is taken.
    const { data: takenUsername } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .eq('username', username)
      .maybeSingle();

    if (takenUsername) {
      return sendError(res, 'Username is already taken.', 409);
    }

    // 3. Create the auth user via Supabase.
    //    full_name and username are stored in raw_user_meta_data so the
    //    handle_new_user() trigger can read them when it creates the profile row.
    const { data: authData, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name, username },
      },
    });

    if (signUpError) {
      console.error('[register] Supabase signUp error:', signUpError.message);

      // Supabase signals duplicate email with a 422 / "already registered" message.
      // Return an identical success-shaped response to prevent email enumeration —
      // an attacker learns nothing about whether the email exists.
      if (
        signUpError.status === 422 ||
        signUpError.message.toLowerCase().includes('already registered') ||
        signUpError.message.toLowerCase().includes('already exists')
      ) {
        return sendCreated(
          res,
          { requires_confirmation: true },
          'If this email is new, a verification link has been sent.'
        );
      }

      return sendError(res, 'Registration failed. Please try again.', 400);
    }

    const { user, session } = authData;

    if (!user) {
      // Supabase returned no error but also no user — should not happen
      return sendError(res, 'Registration failed. Please try again.', 500);
    }

    // 4. The handle_new_user() trigger auto-creates a profile row with a
    //    generated username (email_prefix_uuid6). Override it with the
    //    user's chosen username and correct full_name immediately.
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from('profiles')
      .update({ username, full_name })
      .eq('id', user.id)
      .select()
      .single();

    if (profileErr) {
      // Profile update failed — log but do not block the response.
      // The user exists in auth and can update their profile later.
      console.error('[register] Profile update error:', profileErr.message);
    }

    // Set httpOnly auth cookies only when Supabase issued a session immediately
    // (i.e. email confirmation is disabled). When confirmation is required, session is null.
    if (session) {
      setAuthCookies(res, session);
    }

    return sendCreated(
      res,
      {
        user:                  safeProfile(profile ?? { id: user.id, username, full_name }, user),
        expires_at:            session?.expires_at ?? null,
        requires_confirmation: !session,
      },
      'Account created successfully.'
    );
  } catch (err) {
    console.error('[register] Unexpected error:', err);
    return sendError(res, 'Registration failed. Please try again.', 500);
  }
}

// ─── POST /api/auth/login ─────────────────────────────────────────────────────
async function login(req, res) {
  try {
    const { email, password } = req.validated;

    // 2. Attempt sign-in
    const { data: authData, error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    // Always return the same message for ANY failure:
    // wrong password / no account / unconfirmed email / rate limited by Supabase
    if (signInError || !authData?.user || !authData?.session) {
      if (signInError) console.error('[login] signIn failed:', signInError.message);
      return sendError(res, 'Invalid credentials.', 401);
    }

    // 3. Fetch the profile — includes username, bio, avatar_url, etc.
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', authData.user.id)
      .single();

    if (profileErr || !profile) {
      console.error('[login] Profile fetch error:', profileErr?.message);
      return sendError(res, 'Login failed. Please try again.', 500);
    }

    // ── 2FA gate ──────────────────────────────────────────────────────────────
    // If 2FA is enabled, do NOT set full auth cookies yet.
    // Set a short-lived cv_2fa_pending httpOnly cookie carrying the session tokens
    // (base64-encoded JSON), then return requires_2fa: true.
    // The client shows a TOTP prompt and POSTs to /api/auth/2fa/verify.
    if (profile.is_2fa_enabled) {
      const pendingPayload = Buffer.from(JSON.stringify({
        userId:       authData.user.id,
        accessToken:  authData.session.access_token,
        refreshToken: authData.session.refresh_token,
        expiresIn:    authData.session.expires_in,
        expiresAt:    Date.now() + 10 * 60 * 1000, // 10-minute window to complete 2FA
      })).toString('base64');

      res.cookie('cv_2fa_pending', pendingPayload, {
        httpOnly: true,
        secure:   _IS_PROD,
        sameSite: _IS_PROD ? 'none' : 'lax',
        path:     '/api/auth/2fa',
        maxAge:   10 * 60 * 1000,
      });

      return sendSuccess(res, { requires_2fa: true }, 'Two-factor authentication required.');
    }

    // Normal flow (no 2FA): set full auth cookies immediately.
    setAuthCookies(res, authData.session);

    return sendSuccess(
      res,
      {
        user:       safeProfile(profile, authData.user),
        expires_at: authData.session.expires_at,
      },
      'Logged in successfully.'
    );
  } catch (err) {
    console.error('[login] Unexpected error:', err);
    return sendError(res, 'Login failed. Please try again.', 500);
  }
}

// ─── POST /api/auth/logout ────────────────────────────────────────────────────
// Protected route — authMiddleware has already validated the token by this point.
async function logout(req, res) {
  try {
    // Invalidate this session on Supabase's side (req.authToken set by authMiddleware).
    const { error } = await supabaseAdmin.auth.admin.signOut(req.authToken, 'local');

    if (error) {
      // Log but don't block — cookie will be cleared regardless.
      console.error('[logout] admin.signOut error:', error.message);
    }

    // Clear both auth cookies so the browser discards them immediately.
    clearAuthCookies(res);

    return sendSuccess(res, null, 'Logged out successfully.');
  } catch (err) {
    console.error('[logout] Unexpected error:', err);
    return sendError(res, 'Logout failed.', 500);
  }
}

// ─── POST /api/auth/refresh ───────────────────────────────────────────────────
// Public — no authMiddleware. Reads the httpOnly cv_refresh cookie, issues new tokens.
// Called automatically by the frontend when the access token is near expiry.
async function refreshToken(req, res) {
  try {
    const rt = req.cookies?.cv_refresh;
    if (!rt) {
      return sendError(res, 'No refresh token.', 401);
    }

    const { data, error } = await supabase.auth.refreshSession({ refresh_token: rt });

    if (error || !data?.session) {
      clearAuthCookies(res);
      return sendError(res, 'Session expired. Please log in again.', 401);
    }

    setAuthCookies(res, data.session);
    return sendSuccess(res, { expires_at: data.session.expires_at }, 'Session refreshed.');
  } catch (err) {
    console.error('[refreshToken] Unexpected error:', err);
    return sendError(res, 'Token refresh failed.', 500);
  }
}

// ─── GET /api/auth/me ────────────────────────────────────────────────────────
// Protected. req.user is the decoded Supabase auth user attached by authMiddleware.
// Always re-fetches from DB so the response is never stale.
async function getMe(req, res) {
  try {
    const { data: profile, error } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', req.user.id)
      .single();

    if (error || !profile) {
      console.error('[getMe] Profile fetch error:', error?.message);
      return sendError(res, 'Could not retrieve profile.', 404);
    }

    return sendSuccess(res, safeProfile(profile, req.user), 'Profile retrieved.');
  } catch (err) {
    console.error('[getMe] Unexpected error:', err);
    return sendError(res, 'Could not retrieve profile.', 500);
  }
}

// ─── PUT /api/auth/profile ────────────────────────────────────────────────────
// Protected. Allows partial updates — only send the fields you want to change.
async function updateProfile(req, res) {
  try {
    // 1. Validate
    const { error: validErr, value } = updateProfileSchema.validate(req.body, {
      abortEarly: false,
      stripUnknown: true,
    });

    if (validErr) {
      return sendError(res, validErr.details.map((d) => d.message).join(' | '), 400);
    }

    // 2. Build sanitized update payload
    const updates = {};

    if (value.username   !== undefined) updates.username   = sanitize(value.username).toLowerCase();
    if (value.full_name  !== undefined) updates.full_name  = sanitize(value.full_name);
    if (value.bio        !== undefined) updates.bio        = sanitize(value.bio);
    if (value.avatar_url !== undefined) {
      const avatarUrl = value.avatar_url;
      // Only allow Supabase Storage URLs — reject arbitrary external image hosts.
      // The dedicated POST /api/auth/avatar endpoint is the correct way to upload.
      if (avatarUrl) {
        const supabaseHost = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
        if (!supabaseHost || !avatarUrl.startsWith(supabaseHost)) {
          return sendError(res, 'avatar_url must be a Supabase Storage URL. Use POST /api/auth/avatar to upload.', 400);
        }
      }
      updates.avatar_url = avatarUrl ?? null;
    }

    // 3. If username is changing, verify it's not taken by someone ELSE
    if (updates.username) {
      const { data: takenUsername } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('username', updates.username)
        .neq('id', req.user.id)        // exclude current user so they can "re-save" their own username
        .maybeSingle();

      if (takenUsername) {
        return sendError(res, 'Username is already taken.', 409);
      }
    }

    // 4. Persist
    const { data: profile, error: updateErr } = await supabaseAdmin
      .from('profiles')
      .update(updates)
      .eq('id', req.user.id)
      .select()
      .single();

    if (updateErr || !profile) {
      console.error('[updateProfile] DB update error:', updateErr?.message);
      return sendError(res, 'Profile update failed.', 500);
    }

    return sendSuccess(res, safeProfile(profile, req.user), 'Profile updated successfully.');
  } catch (err) {
    console.error('[updateProfile] Unexpected error:', err);
    return sendError(res, 'Profile update failed.', 500);
  }
}

// ─── GET /api/auth/check-username ────────────────────────────────────────────
// Public. Returns whether a username is available.
// Rate-limited in the router. Validates format before hitting the DB.
async function checkUsername(req, res) {
  try {
    const { username } = req.query;

    if (!username || typeof username !== 'string') {
      return sendError(res, 'username query parameter is required.', 400);
    }

    // Register lowercases usernames — check the lowercase form
    const clean = username.trim().toLowerCase();

    // Validate format first — no DB round-trip needed for invalid input
    if (!/^[a-zA-Z0-9_]{3,30}$/.test(clean)) {
      return sendSuccess(
        res,
        { available: false, reason: 'invalid_format' },
        'Username format is invalid.'
      );
    }

    const { data, error } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .eq('username', clean)
      .maybeSingle();

    if (error) {
      console.error('[checkUsername] DB error:', error.message);
      return sendError(res, 'Failed to check username.', 500);
    }

    return sendSuccess(
      res,
      { available: !data },
      'Username availability checked.'
    );
  } catch (err) {
    console.error('[checkUsername] Unexpected error:', err);
    return sendError(res, 'Failed to check username.', 500);
  }
}

// ─── POST /api/auth/avatar  [protected] ───────────────────────────────────────
// Accepts base64 data URL (data:image/...;base64,...), uploads to storage,
// updates profile.avatar_url, returns the new URL.
const avatarSchema = Joi.object({
  // Reject oversized strings BEFORE the expensive Buffer.from() decode.
  // 2 MB binary → ~2.73 MB base64; 3 MB gives a safe margin without allowing abuse.
  avatar: Joi.string()
    .max(3_000_000)
    .pattern(/^data:image\/(jpeg|jpg|png|webp);base64,/)
    .required(),
});

async function uploadAvatarRoute(req, res) {
  try {
    const { error: validErr, value } = avatarSchema.validate(req.body, { stripUnknown: true });
    if (validErr) {
      return sendError(res, 'Invalid image data. Provide a base64 data URL (image/jpeg, png, or webp).', 400);
    }

    const match = value.avatar.match(/^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/);
    if (!match) return sendError(res, 'Invalid image format.', 400);

    const mimeType = match[1] === 'jpg' ? 'image/jpeg' : `image/${match[1]}`;
    const base64Data = match[2];
    const buffer = Buffer.from(base64Data, 'base64');

    if (buffer.length > 2 * 1024 * 1024) {
      return sendError(res, 'Image must be under 2 MB.', 400);
    }

    // Verify magic bytes — reject files whose content doesn't match the declared type.
    // Prevents executables / SVGs being stored under a fake data:image/jpeg prefix.
    if (!verifyImageMagicBytes(buffer, mimeType)) {
      return sendError(res, 'Image content does not match its declared format.', 400);
    }

    // Fetch the current avatar URL before uploading so we can delete the old file afterward.
    const { data: existingProfile } = await supabaseAdmin
      .from('profiles')
      .select('avatar_url')
      .eq('id', req.user.id)
      .single();
    const oldAvatarUrl = existingProfile?.avatar_url ?? null;

    const avatarUrl = await uploadAvatar(buffer, req.user.id, mimeType);

    const { data: profile, error: updateErr } = await supabaseAdmin
      .from('profiles')
      .update({ avatar_url: avatarUrl })
      .eq('id', req.user.id)
      .select()
      .single();

    if (updateErr || !profile) {
      console.error('[uploadAvatar] Profile update error:', updateErr?.message);
      return sendError(res, 'Profile update failed.', 500);
    }

    // Delete the previous avatar — fire-and-forget; a cleanup failure must never
    // block the response. Only attempt deletion for Supabase-hosted URLs.
    if (oldAvatarUrl && oldAvatarUrl.includes('/storage/v1/object/public/')) {
      deleteFile(oldAvatarUrl).catch((e) =>
        console.warn('[uploadAvatar] Old avatar cleanup failed:', e.message)
      );
    }

    return sendSuccess(res, { avatar_url: avatarUrl }, 'Avatar updated.');
  } catch (err) {
    console.error('[uploadAvatar] Unexpected error:', err);
    return sendError(res, 'Avatar upload failed.', 500);
  }
}

// ─── PUT /api/auth/password  [protected] ────────────────────────────────────
// Change password. Verifies current password, then updates via Supabase Admin.
const changePasswordSchema = Joi.object({
  current_password: Joi.string().required(),
  new_password:     Joi.string().min(8).max(72).required(),
});

async function changePassword(req, res) {
  try {
    const { error: validErr, value } = changePasswordSchema.validate(req.body, { stripUnknown: true });
    if (validErr) {
      return sendError(res, validErr.details.map((d) => d.message).join(' | '), 400);
    }

    // signInWithPassword creates a real Supabase session — we only need it to
    // verify the credential, so we revoke the new session immediately after.
    const { data: verifyData, error: signErr } = await supabase.auth.signInWithPassword({
      email:    req.user.email,
      password: value.current_password,
    });

    if (signErr || !verifyData?.user) {
      return sendError(res, 'Current password is incorrect.', 401);
    }

    // Revoke the temporary verification session so it doesn't linger.
    if (verifyData.session) {
      supabaseAdmin.auth.admin.signOut(verifyData.session.access_token, 'local')
        .catch((e) => console.warn('[changePassword] Verification session revoke failed:', e.message));
    }

    const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, {
      password: value.new_password,
    });

    if (updateErr) {
      console.error('[changePassword] Update error:', updateErr.message);
      return sendError(res, 'Password update failed.', 500);
    }

    // Sign out all sessions globally — old tokens are invalid once the password changes.
    // The client must log in again with the new password.
    clearAuthCookies(res);
    supabaseAdmin.auth.admin.signOut(req.authToken, 'global')
      .catch((e) => console.warn('[changePassword] Global sign-out failed:', e.message));

    return sendSuccess(res, null, 'Password updated. Please log in again.');
  } catch (err) {
    console.error('[changePassword] Unexpected error:', err);
    return sendError(res, 'Password update failed.', 500);
  }
}

// ─── DELETE /api/auth/account  [protected] ───────────────────────────────────
// Permanently delete account. Requires password confirmation.
//
// delete_files (optional, default false):
//   false → account + profile are deleted; uploaded scripts remain in both the
//            database and Supabase Storage (user_id becomes NULL via SET NULL),
//            so other users can still download them.
//   true  → account + profile + every uploaded file (Storage + DB row) are wiped;
//            scripts will no longer appear anywhere in the app.
const deleteAccountSchema = Joi.object({
  password:     Joi.string().required(),
  delete_files: Joi.boolean().default(false),
});

async function deleteAccount(req, res) {
  try {
    const { error: validErr, value } = deleteAccountSchema.validate(req.body, { stripUnknown: true });
    if (validErr) {
      return sendError(res, 'Password is required to confirm.', 400);
    }

    // Always verify password before any destructive action.
    // signInWithPassword creates a Supabase session — revoke it immediately.
    const { data: verifyData, error: signErr } = await supabase.auth.signInWithPassword({
      email:    req.user.email,
      password: value.password,
    });

    if (signErr) {
      return sendError(res, 'Incorrect password.', 401);
    }

    if (verifyData?.session) {
      supabaseAdmin.auth.admin.signOut(verifyData.session.access_token, 'local')
        .catch((e) => console.warn('[deleteAccount] Verification session revoke failed:', e.message));
    }

    const userId = req.user.id;

    // Always clean up the avatar — it is personal data regardless of delete_files.
    const { data: profileForCleanup } = await supabaseAdmin
      .from('profiles')
      .select('avatar_url')
      .eq('id', userId)
      .single();

    if (profileForCleanup?.avatar_url &&
        profileForCleanup.avatar_url.includes('/storage/v1/object/public/')) {
      await deleteFile(profileForCleanup.avatar_url)
        .catch((e) => console.error('[deleteAccount] Avatar delete failed:', e.message));
    }

    if (value.delete_files) {
      // ── Step 1: fetch all storage file URLs for this user's scripts ──────────
      const { data: scripts, error: fetchErr } = await supabaseAdmin
        .from('scripts')
        .select('id, file_url')
        .eq('user_id', userId);

      if (fetchErr) {
        console.error('[deleteAccount] Failed to fetch scripts for cleanup:', fetchErr.message);
        return sendError(res, 'Account deletion failed. Please try again.', 500);
      }

      if (scripts && scripts.length > 0) {
        // ── Step 2: delete each file from Supabase Storage ───────────────────
        // allSettled so a single storage failure doesn't abort the whole process.
        await Promise.allSettled(
          scripts.map(async (s) => {
            try {
              await deleteFile(s.file_url);
            } catch (err) {
              // Log for observability but continue — orphaned storage objects are
              // preferable to a stuck account deletion.
              console.error(`[deleteAccount] Storage delete failed for script ${s.id}:`, err.message);
            }
          })
        );

        // ── Step 3: delete script records from the database ──────────────────
        const { error: deleteScriptsErr } = await supabaseAdmin
          .from('scripts')
          .delete()
          .eq('user_id', userId);

        if (deleteScriptsErr) {
          console.error('[deleteAccount] Script DB delete failed:', deleteScriptsErr.message);
          return sendError(res, 'Account deletion failed. Please try again.', 500);
        }
      }
    }
    // If delete_files=false we skip the block above entirely. The CASCADE on
    // auth.users → profiles will fire next; scripts.user_id becomes NULL via
    // the SET NULL rule, leaving the files and DB rows intact for other users.

    // ── Step 4: delete the auth user (triggers CASCADE → profiles deleted) ───
    const { error: deleteErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (deleteErr) {
      console.error('[deleteAccount] Delete error:', deleteErr.message);
      return sendError(res, 'Account deletion failed.', 500);
    }

    return sendSuccess(res, null, 'Account deleted.');
  } catch (err) {
    console.error('[deleteAccount] Unexpected error:', err);
    return sendError(res, 'Account deletion failed.', 500);
  }
}

// ─── POST /api/auth/forgot-password ──────────────────────────────────────────
// Public. Sends a password-reset email via Supabase.
// Always returns 200 — never confirms whether the email is registered (anti-enumeration).
async function forgotPassword(req, res) {
  try {
    const { email } = req.validated;

    const resetUrl = `${process.env.FRONTEND_URL || ''}/pages/reset-password.html`;

    // Intentionally fire-and-forget: even if Supabase returns an error (e.g., user not found)
    // we return the same success response so attackers can't enumerate registered emails.
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: resetUrl,
    });

    if (error) {
      // Log for observability but do NOT surface to the client.
      console.error('[forgotPassword] Supabase error (not exposed to client):', error.message);
    }

    return sendSuccess(
      res,
      null,
      'If an account with that email exists, a reset link has been sent.'
    );
  } catch (err) {
    console.error('[forgotPassword] Unexpected error:', err);
    // Still return 200 to avoid enumeration
    return sendSuccess(res, null, 'If an account with that email exists, a reset link has been sent.');
  }
}

// ─── POST /api/auth/reset-password ───────────────────────────────────────────
// Public. Verifies the recovery token from the email link, then updates the password.
// Expects:
//   token    — the access_token from the Supabase recovery email URL hash
//   type     — must be "recovery" (extracted from the URL hash by the frontend)
//   password — the new password
//
// Security layers:
//   1. Joi validates type === 'recovery' (client must explicitly pass this)
//   2. JWT payload is decoded to verify amr.method === 'otp' (recovery tokens
//      are issued via OTP; regular password-login tokens have method 'password')
//   3. supabase.auth.getUser() verifies signature + expiry
//   4. All sessions are invalidated after success
async function resetPassword(req, res) {
  try {
    const { token, password } = req.validated;
    // req.validated.type is already guaranteed to be 'recovery' by Joi.

    // Decode the JWT payload (without re-verifying signature — getUser does that).
    // Check that the Authentication Methods Reference (amr) shows 'otp', which is
    // what Supabase sets for recovery/magic-link tokens.
    // Regular password-login sessions have amr method 'password' and would fail here.
    const payload = decodeJwtPayload(token);
    if (!payload) {
      return sendError(res, 'Reset link is invalid or has expired. Please request a new one.', 400);
    }

    const amrMethods = Array.isArray(payload.amr) ? payload.amr.map((a) => a.method) : [];
    if (!amrMethods.includes('otp')) {
      // Token was not issued via email OTP — likely a regular session token being abused.
      console.warn('[resetPassword] Non-OTP token rejected. amr:', payload.amr);
      return sendError(res, 'Reset link is invalid or has expired. Please request a new one.', 400);
    }

    // Verify token signature and expiry.
    const { data: { user }, error: userErr } = await supabase.auth.getUser(token);

    if (userErr || !user) {
      console.error('[resetPassword] Token verification failed:', userErr?.message);
      return sendError(res, 'Reset link is invalid or has expired. Please request a new one.', 400);
    }

    // Update the password using the admin client.
    const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
      password,
    });

    if (updateErr) {
      console.error('[resetPassword] Password update error:', updateErr.message);
      return sendError(res, 'Password reset failed. Please try again.', 500);
    }

    // Sign out all active sessions — the old password is no longer valid and any
    // stolen sessions should be invalidated immediately.
    supabaseAdmin.auth.admin.signOut(token, 'global')
      .catch((e) => console.warn('[resetPassword] Global sign-out failed:', e.message));

    return sendSuccess(res, null, 'Password reset successfully. You can now sign in.');
  } catch (err) {
    console.error('[resetPassword] Unexpected error:', err);
    return sendError(res, 'Password reset failed. Please try again.', 500);
  }
}

module.exports = { register, login, logout, refreshToken, getMe, updateProfile, checkUsername, uploadAvatarRoute, changePassword, deleteAccount, forgotPassword, resetPassword };
