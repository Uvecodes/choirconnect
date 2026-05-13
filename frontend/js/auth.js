/* =============================================================================
   auth.js — ChoirVault Authentication Module

   Extends window.CV (created by utils.js) with auth-specific functions.
   Must be loaded AFTER utils.js in every page that needs auth.

   TOKEN STORAGE DESIGN
   ─────────────────────────────────────────────────────────────────────────────
   Access and refresh tokens are stored exclusively in httpOnly cookies set by
   the Express backend. JavaScript on this page CANNOT read them — this is the
   security guarantee that prevents XSS token theft.

   What we DO store in sessionStorage / localStorage:
     • cv_user       — public profile object (no sensitive data)
     • cv_expires_at — Unix timestamp (seconds) of token expiry, for scheduling
                       the auto-logout timer without reading the token
     • cv_remember   — flag: "1" means localStorage was chosen at login

   Default (no "remember me"): sessionStorage
     • Cleared when the browser tab is closed.

   With "remember me": localStorage
     • Persists across restarts. The httpOnly cookie has its own expiry.
   ============================================================================= */

'use strict';

(function extendCV(CV) {
  if (!CV) {
    console.error('[auth.js] window.CV not found. Ensure utils.js is loaded first.');
    return;
  }

  // ── Storage keys ───────────────────────────────────────────────────────────
  const USER_KEY       = 'cv_user';
  const EXPIRES_AT_KEY = 'cv_expires_at';
  const REMEMBER_KEY   = 'cv_remember';

  // ── Session helpers ────────────────────────────────────────────────────────

  CV.getUser = function () {
    try {
      const raw = sessionStorage.getItem(USER_KEY) || localStorage.getItem(USER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  CV.isAuthenticated = function () {
    // Presence of cached user data is the client-side auth signal.
    // The actual token lives in an httpOnly cookie the server validates.
    return !!CV.getUser();
  };

  /**
   * Persist a new auth session (user data + expiry — NOT the token).
   * @param {{ expires_at?: number }} session  – session metadata from the server
   * @param {object}  user     – public profile object
   * @param {boolean} remember – if true, use localStorage
   */
  CV.setSession = function (session, user, remember = false) {
    const store = remember ? localStorage : sessionStorage;
    store.setItem(USER_KEY, JSON.stringify(user));
    if (session?.expires_at) store.setItem(EXPIRES_AT_KEY, String(session.expires_at));
    if (remember) localStorage.setItem(REMEMBER_KEY, '1');
  };

  /**
   * Erase all client-side auth state (does NOT clear httpOnly cookies —
   * that requires a server-side logout call).
   */
  CV.clearToken = function () {
    [sessionStorage, localStorage].forEach((s) => {
      s.removeItem(USER_KEY);
      s.removeItem(EXPIRES_AT_KEY);
      s.removeItem(REMEMBER_KEY);
    });
  };

  // Kept for backward compatibility with any code that calls CV.getToken().
  // Returns null — tokens are in httpOnly cookies, not accessible to JS.
  CV.getToken = function () { return null; };

  CV.getAuthHeader = function () { return {}; };

  // ── Input sanitization ──────────────────────────────────────────────────────
  CV.sanitizeInput = function (str) {
    if (typeof str !== 'string') return '';
    return str.trim().replace(/<[^>]*>/g, '').replace(/\0/g, '');
  };

  // ── Auto-logout on JWT expiry ──────────────────────────────────────────────
  let _autoLogoutTimer = null;

  /**
   * Schedule a token refresh (then logout if refresh fails) before the JWT expires.
   * @param {number} expiresAt – Unix timestamp in seconds (session.expires_at)
   */
  CV.scheduleAutoLogout = function (expiresAt) {
    if (_autoLogoutTimer) {
      clearTimeout(_autoLogoutTimer);
      _autoLogoutTimer = null;
    }

    if (!expiresAt) return;

    const expiresInMs = expiresAt * 1000 - Date.now();

    if (expiresInMs <= 0) {
      CV.clearToken();
      return;
    }

    // Attempt a silent refresh 60 seconds before expiry.
    // If the refresh succeeds the timer is rescheduled with the new expiry.
    // If it fails, log the user out.
    const delay = Math.max(0, expiresInMs - 60_000);

    _autoLogoutTimer = setTimeout(async () => {
      const refreshed = await CV.tryRefresh();
      if (!refreshed) {
        await CV.logout({ showExpiredMessage: true });
      }
    }, delay);
  };

  /**
   * Attempt a silent token refresh via POST /api/auth/refresh.
   * On success: updates stored expires_at and reschedules the auto-logout timer.
   * @returns {Promise<boolean>}
   */
  CV.tryRefresh = async function () {
    try {
      const data = await CV.api?.auth?.refreshToken?.();
      const expiresAt = data?.expires_at ?? null;
      if (!expiresAt) return false;
      // Persist new expiry
      const remember = !!localStorage.getItem(REMEMBER_KEY);
      (remember ? localStorage : sessionStorage).setItem(EXPIRES_AT_KEY, String(expiresAt));
      CV.scheduleAutoLogout(expiresAt);
      return true;
    } catch {
      return false;
    }
  };

  // ── Auth API wrappers ──────────────────────────────────────────────────────

  /**
   * Sign in an existing user.
   * The server sets httpOnly cookies; we only store user + expires_at locally.
   */
  CV.login = async function ({ email, password, remember = false } = {}) {
    let res;
    if (CV.api?.auth?.login) {
      res = await CV.api.auth.login({
        email: CV.sanitizeInput(email),
        password,
      });
    } else {
      const raw = await fetch((CV.apiBase || 'http://localhost:5000') + '/api/auth/login', {
        method:      'POST',
        credentials: 'include',
        headers:     { 'Content-Type': 'application/json' },
        body:        JSON.stringify({ email: CV.sanitizeInput(email), password }),
      });
      const json = await raw.json().catch(() => ({}));
      if (!raw.ok) { const e = new Error(json.message || 'Login failed'); e.status = raw.status; throw e; }
      res = json?.data ?? json;
    }

    const { user, expires_at, requires_2fa } = res ?? {};

    // 2FA required — store remember pref and redirect to verification page
    if (requires_2fa) {
      sessionStorage.setItem('cv_2fa_remember', remember ? '1' : '0');
      const verifyUrl = window.location.pathname.includes('/pages/')
        ? 'verify-2fa.html'
        : 'pages/verify-2fa.html';
      const next = new URLSearchParams(window.location.search).get('next') || '';
      window.location.href = next ? `${verifyUrl}?next=${encodeURIComponent(next)}` : verifyUrl;
      return { requires_2fa: true };
    }

    if (!user) {
      throw new Error('Unexpected server response — please try again.');
    }

    CV.setSession({ expires_at }, user, remember);
    if (expires_at) CV.scheduleAutoLogout(expires_at);

    return { user, expires_at };
  };

  /**
   * Create a new account.
   * If Supabase email confirmation is enabled, requires_confirmation will be true
   * and no session cookies will be set — redirect the user to their inbox.
   */
  CV.register = async function ({ fullName, username, email, password } = {}) {
    let res;
    if (CV.api?.auth?.register) {
      res = await CV.api.auth.register({
        full_name: CV.sanitizeInput(fullName),
        username:  CV.sanitizeInput(username),
        email:     CV.sanitizeInput(email),
        password,
      });
    } else {
      const raw = await fetch((CV.apiBase || 'http://localhost:5000') + '/api/auth/register', {
        method:      'POST',
        credentials: 'include',
        headers:     { 'Content-Type': 'application/json' },
        body:        JSON.stringify({
          full_name: CV.sanitizeInput(fullName),
          username:  CV.sanitizeInput(username),
          email:     CV.sanitizeInput(email),
          password,
        }),
      });
      const json = await raw.json().catch(() => ({}));
      if (!raw.ok) { const e = new Error(json.message || 'Registration failed'); e.status = raw.status; throw e; }
      res = json?.data ?? json;
    }

    const { user, expires_at, requires_confirmation } = res ?? {};

    if (user && !requires_confirmation) {
      CV.setSession({ expires_at }, user, false);
      if (expires_at) CV.scheduleAutoLogout(expires_at);
    }

    return { user, expires_at, requires_confirmation: !!requires_confirmation };
  };

  /**
   * Sign out the current user.
   * Always clears local state. Best-effort server-side session revocation.
   */
  CV.logout = async function ({ showExpiredMessage = false, redirect = true } = {}) {
    try {
      if (CV.api?.auth?.logout) {
        await CV.api.auth.logout();
      } else {
        await fetch((CV.apiBase || 'http://localhost:5000') + '/api/auth/logout', {
          method:      'POST',
          credentials: 'include',
        });
      }
    } catch (err) {
      console.warn('[auth] Server logout failed:', err.message);
    }

    CV.clearToken();

    if (_autoLogoutTimer) {
      clearTimeout(_autoLogoutTimer);
      _autoLogoutTimer = null;
    }

    if (redirect) {
      _redirectToLogin(showExpiredMessage);
    }
  };

  /**
   * Guard: redirect unauthenticated users to the login page.
   */
  CV.protectPage = function () {
    if (!CV.isAuthenticated()) {
      const next = encodeURIComponent(window.location.href);
      window.location.href = `${_getLoginUrl()}?next=${next}`;
      return false;
    }

    // Re-arm the auto-logout timer using the stored expiry
    const raw = sessionStorage.getItem(EXPIRES_AT_KEY) || localStorage.getItem(EXPIRES_AT_KEY);
    if (raw) CV.scheduleAutoLogout(parseInt(raw, 10));

    return true;
  };

  // ── Internal helpers ───────────────────────────────────────────────────────

  function _getLoginUrl() {
    return window.location.pathname.includes('/pages/')
      ? 'login.html'
      : 'pages/login.html';
  }

  function _redirectToLogin(showExpiredMessage = false) {
    const url = _getLoginUrl();
    window.location.href = showExpiredMessage ? `${url}?expired=1` : url;
  }

})(window.CV);
