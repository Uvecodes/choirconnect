/* =============================================================================
   ChoirVault — Centralized API Layer

   Single file for ALL frontend ↔ backend communication.
   Load AFTER utils.js (and auth.js if using token storage).

   Auth tokens are stored in httpOnly cookies set by the server.
   All requests use credentials: 'include' so the browser sends them automatically.
   The Authorization header is no longer used — tokens are never in JS memory.

   Config: API_BASE — override via window.CV_CONFIG.apiBase
   ============================================================================= */

'use strict';

(function () {
  const cfg = window.CV_CONFIG || {};
  const API_BASE = (cfg.apiBase || 'http://localhost:5000') + '/api';
  const IS_DEV = cfg.env !== 'production' && !/production/i.test(window.location.hostname);

  const USER_KEY = 'cv_user';

  function clearSession() {
    [sessionStorage, localStorage].forEach((s) => {
      s.removeItem(USER_KEY);
      s.removeItem('cv_remember');
      s.removeItem('cv_expires_at');
    });
    if (window.CV?.clearToken) window.CV.clearToken();
  }

  function getLoginUrl() {
    return window.location.pathname.includes('/pages/') ? 'login.html' : 'pages/login.html';
  }

  function sanitizeError(msg) {
    if (typeof msg !== 'string') return 'An error occurred.';
    const div = document.createElement('div');
    div.textContent = msg;
    return div.innerHTML.replace(/<[^>]*>/g, '').replace(/\0/g, '').trim().slice(0, 200) || 'An error occurred.';
  }

  // ── Token refresh ────────────────────────────────────────────────────────────
  // Called automatically on 401. Makes one attempt to get a new access token
  // using the httpOnly refresh cookie. Returns true on success, false on failure.

  let _refreshing = false;

  async function _tryRefresh() {
    if (_refreshing) return false;
    _refreshing = true;
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method:      'POST',
        credentials: 'include',
      });
      if (!res.ok) return false;
      const data = await res.json().catch(() => ({}));
      // Let auth.js update its auto-logout timer with the new expiry
      const expiresAt = data?.data?.expires_at ?? null;
      if (expiresAt && window.CV?.scheduleAutoLogout) {
        window.CV.scheduleAutoLogout(expiresAt);
        // Persist for protectPage() on next navigation
        const remember = !!localStorage.getItem('cv_remember');
        (remember ? localStorage : sessionStorage).setItem('cv_expires_at', String(expiresAt));
      }
      return true;
    } catch {
      return false;
    } finally {
      _refreshing = false;
    }
  }

  // ── Core request helper ──────────────────────────────────────────────────────

  async function request(endpoint, options = {}, _isRetry = false) {
    const headers = { ...options.headers };

    let body = options.body;
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.json);
    }

    const response = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers,
      body,
      credentials: 'include',   // send httpOnly auth cookies automatically
    });

    if (response.status === 204) return null;

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      if (response.status === 401 && !_isRetry) {
        const isAuthEndpoint = /^\/(auth\/login|auth\/register|auth\/refresh|auth\/2fa\/verify)/.test(endpoint);
        if (!isAuthEndpoint) {
          // Attempt one silent token refresh, then retry the original request.
          const refreshed = await _tryRefresh();
          if (refreshed) {
            return request(endpoint, options, true);
          }
          clearSession();
          const next = encodeURIComponent(window.location.href);
          window.location.href = `${getLoginUrl()}?next=${next}&expired=1`;
        }
      }
      const msg = sanitizeError(data.message || `Request failed (${response.status})`);
      if (IS_DEV) console.error('[api]', endpoint, response.status, data);
      const err = new Error(msg);
      err.status = response.status;
      err.data = data;
      throw err;
    }

    return data;
  }

  function unwrap(res) {
    if (!res) return null;
    return res.data !== undefined ? res.data : res;
  }

  // ── XHR upload (with progress reporting) ────────────────────────────────────

  function xhrUpload(url, formData, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const fullUrl = `${API_BASE}${url}`;

      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable && typeof onProgress === 'function') {
          onProgress({ loaded: e.loaded, total: e.total, percent: (e.loaded / e.total) * 100 });
        }
      });

      xhr.addEventListener('load', () => {
        if (xhr.status === 204) return resolve(null);
        let data;
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {
          data = {};
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
        } else {
          if (xhr.status === 401) {
            clearSession();
            const next = encodeURIComponent(window.location.href);
            window.location.href = `${getLoginUrl()}?next=${next}&expired=1`;
          }
          const err = new Error(sanitizeError(data.message || `Upload failed (${xhr.status})`));
          err.status = xhr.status;
          err.data = data;
          if (IS_DEV) console.error('[api]', url, xhr.status, data);
          reject(err);
        }
      });

      xhr.addEventListener('error', () => reject(new Error('Network error')));
      xhr.open('POST', fullUrl);
      xhr.withCredentials = true;   // send httpOnly auth cookies
      xhr.send(formData);
    });
  }

  // =============================================================================
  // AUTH
  // =============================================================================

  const auth = {
    register(data) {
      return request('/auth/register', { method: 'POST', json: data }).then(unwrap);
    },
    login(data) {
      return request('/auth/login', { method: 'POST', json: data }).then(unwrap);
    },
    logout() {
      return request('/auth/logout', { method: 'POST' }).then(() => {
        clearSession();
        return null;
      });
    },
    refreshToken() {
      return request('/auth/refresh', { method: 'POST' }).then(unwrap);
    },
    getMe() {
      return request('/auth/me').then(unwrap);
    },
    updateProfile(data) {
      return request('/auth/profile', { method: 'PUT', json: data }).then(unwrap);
    },
    changePassword(data) {
      return request('/auth/password', { method: 'PUT', json: data }).then(() => null);
    },
    uploadAvatar(avatarDataUrl) {
      return request('/auth/avatar', { method: 'POST', json: { avatar: avatarDataUrl } }).then(unwrap);
    },
    deleteAccount(password) {
      return request('/auth/account', { method: 'DELETE', json: { password } }).then(() => null);
    },
    checkUsername(username) {
      return request(`/auth/check-username?username=${encodeURIComponent(username)}`).then(unwrap);
    },
    forgotPassword(email) {
      return request('/auth/forgot-password', { method: 'POST', json: { email } }).then(() => null);
    },
    resetPassword(token, password) {
      return request('/auth/reset-password', { method: 'POST', json: { token, password } }).then(() => null);
    },
  };

  // =============================================================================
  // SCRIPTS
  // =============================================================================

  const scripts = {
    getAll(params = {}) {
      const q = new URLSearchParams();
      if (params.search) q.set('search', params.search);
      if (params.voice_type) q.set('voice_type', params.voice_type);
      if (params.genre) q.set('genre', params.genre);
      if (params.occasion) q.set('occasion', params.occasion);
      if (params.language) q.set('language', params.language);
      if (params.sort) q.set('sort', params.sort);
      if (params.page) q.set('page', params.page);
      if (params.limit) q.set('limit', params.limit);
      const query = q.toString();
      return request(`/scripts${query ? '?' + query : ''}`).then(unwrap);
    },
    getById(id) {
      return request(`/scripts/${id}`).then(unwrap);
    },
    upload(formData, onProgress) {
      return xhrUpload('/scripts/upload', formData, onProgress).then(unwrap);
    },
    update(id, data) {
      return request(`/scripts/${id}`, { method: 'PUT', json: data }).then(unwrap);
    },
    delete(id) {
      return request(`/scripts/${id}`, { method: 'DELETE' }).then(() => null);
    },
    download(id) {
      return request(`/scripts/${id}/download`, { method: 'POST' }).then((res) => {
        const d = res?.data ?? res;
        return d?.file_url ?? d;
      });
    },
    getStats() {
      return request('/scripts/stats').then(unwrap);
    },
    getMine(params = {}) {
      const q = new URLSearchParams();
      if (params.limit) q.set('limit', params.limit);
      if (params.page) q.set('page', params.page);
      const query = q.toString();
      return request(`/scripts/mine${query ? '?' + query : ''}`).then(unwrap);
    },

    // ── Comments ───────────────────────────────────────────────
    getComments(id, page = 1, limit = 20) {
      return request(`/scripts/${id}/comments?page=${page}&limit=${limit}`).then(unwrap);
    },
    addComment(id, body) {
      return request(`/scripts/${id}/comments`, { method: 'POST', json: { body } }).then(unwrap);
    },
    deleteComment(id, commentId) {
      return request(`/scripts/${id}/comments/${commentId}`, { method: 'DELETE' }).then(() => null);
    },

    // ── Ratings ────────────────────────────────────────────────
    getRating(id) {
      return request(`/scripts/${id}/ratings`).then(unwrap);
    },
    setRating(id, score) {
      return request(`/scripts/${id}/ratings`, { method: 'POST', json: { score } }).then(unwrap);
    },
    deleteRating(id) {
      return request(`/scripts/${id}/ratings`, { method: 'DELETE' }).then(() => null);
    },

    // ── Reviews ────────────────────────────────────────────────
    getReviews(id, page = 1, limit = 10) {
      return request(`/scripts/${id}/reviews?page=${page}&limit=${limit}`).then(unwrap);
    },
    upsertReview(id, score, body) {
      return request(`/scripts/${id}/reviews`, { method: 'POST', json: { score, body } }).then(unwrap);
    },
    deleteReview(id, rid) {
      return request(`/scripts/${id}/reviews/${rid}`, { method: 'DELETE' }).then(() => null);
    },

    // ── Related ────────────────────────────────────────────────
    getRelated(id) {
      return request(`/scripts/${id}/related`).then(unwrap);
    },
  };

  // =============================================================================
  // USERS
  // =============================================================================

  const users = {
    getProfile(username, params = {}) {
      const q = new URLSearchParams();
      if (params.limit) q.set('limit', params.limit);
      if (params.page) q.set('page', params.page);
      const query = q.toString();
      return request(`/users/${encodeURIComponent(username)}${query ? '?' + query : ''}`).then(unwrap);
    },
    addBookmark(scriptId) {
      return request(`/users/me/bookmarks/${scriptId}`, { method: 'POST' }).then(unwrap);
    },
    removeBookmark(scriptId) {
      return request(`/users/me/bookmarks/${scriptId}`, { method: 'DELETE' }).then(() => null);
    },
    getMyBookmarks(params = {}) {
      const q = new URLSearchParams();
      if (params.page) q.set('page', params.page);
      if (params.limit) q.set('limit', params.limit);
      const query = q.toString();
      return request(`/users/me/bookmarks${query ? '?' + query : ''}`).then(unwrap);
    },
    getDownloadHistory(params = {}) {
      const q = new URLSearchParams();
      if (params.page) q.set('page', params.page);
      if (params.limit) q.set('limit', params.limit);
      const query = q.toString();
      return request(`/users/me/downloads${query ? '?' + query : ''}`).then(unwrap);
    },
  };

  // =============================================================================
  // NOTIFICATIONS
  // =============================================================================

  const notifications = {
    list(params = {}) {
      const q = new URLSearchParams();
      if (params.page)  q.set('page',  params.page);
      if (params.limit) q.set('limit', params.limit);
      const query = q.toString();
      return request(`/notifications${query ? '?' + query : ''}`).then(unwrap);
    },
    getUnreadCount() {
      return request('/notifications/unread').then(unwrap);
    },
    markAllRead() {
      return request('/notifications/read-all', { method: 'PUT' }).then(() => null);
    },
    markRead(id) {
      return request(`/notifications/${id}/read`, { method: 'PUT' }).then(() => null);
    },
    delete(id) {
      return request(`/notifications/${id}`, { method: 'DELETE' }).then(() => null);
    },
  };

  // =============================================================================
  // TWO-FACTOR AUTHENTICATION
  // =============================================================================

  const twoFA = {
    setup() {
      return request('/auth/2fa/setup').then(unwrap);
    },
    enable(secret, code) {
      return request('/auth/2fa/enable', { method: 'POST', json: { secret, code } }).then(unwrap);
    },
    disable(code) {
      return request('/auth/2fa/disable', { method: 'POST', json: { code } }).then(() => null);
    },
    verify(code) {
      return request('/auth/2fa/verify', { method: 'POST', json: { code } }).then(unwrap);
    },
    regenerateBackupCodes(code) {
      return request('/auth/2fa/backup-codes', { method: 'POST', json: { code } }).then(unwrap);
    },
  };

  // =============================================================================
  // PAYMENTS
  // =============================================================================

  const payments = {
    initiate(plan_key) {
      return request('/payments/initiate', { method: 'POST', json: { plan_key } }).then(unwrap);
    },
    getStatus() {
      return request('/payments/status').then(unwrap);
    },
    cancel() {
      return request('/payments/cancel', { method: 'POST' }).then(() => null);
    },
  };

  window.CV = window.CV || {};
  window.CV.api = { auth, scripts, users, notifications, twoFA, payments };
  window.CV.API_BASE = API_BASE.replace(/\/api$/, '');
})();
