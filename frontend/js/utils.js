/* =============================================================================
   ChoirVault — Shared Frontend Utilities
   Loaded before any page-specific script.
   No dependencies. No build step. Pure ES2020.
   ============================================================================= */

'use strict';

// =============================================================================
// CONFIG
// Inject per-environment values via window.CV_CONFIG before this script loads:
//   <script>window.CV_CONFIG = { apiBase: 'https://api.myapp.com' };</script>
// Falls back to localhost for local development.
// =============================================================================

const _cvDefaults = (() => {
  const cfg = window.CV_CONFIG || {};

  return {
    apiBase: cfg.apiBase || 'http://localhost:5000',
  };
})();


// =============================================================================
// AUTH TOKEN  (stored in localStorage)
// =============================================================================

const TOKEN_KEY = 'cv_token';
const USER_KEY  = 'cv_user';

function getToken()  { return localStorage.getItem(TOKEN_KEY); }
function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}
function setSession(session, user) {
  localStorage.setItem(TOKEN_KEY, session.access_token);
  localStorage.setItem(USER_KEY,  JSON.stringify(user));
}
function getUser() {
  try { return JSON.parse(localStorage.getItem(USER_KEY)); }
  catch { return null; }
}
function isAuthenticated() { return !!getToken(); }


// =============================================================================
// API FETCH WRAPPER
// =============================================================================

/**
 * Wraps fetch with:
 *   - automatic Authorization header injection
 *   - JSON request/response handling
 *   - structured error throwing (err.status, err.data)
 *
 * @param {string} endpoint   - path relative to /api, e.g. '/scripts?limit=6'
 * @param {object} [options]  - standard fetch options + optional `json` body shortcut
 * @returns {Promise<object>} - parsed response body on success
 * @throws  {Error}           - with .status and .data on non-2xx responses
 */
async function api(endpoint, options = {}) {
  const token = getToken();

  const headers = { ...options.headers };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  // Shortcut: pass `json` instead of body + Content-Type
  let body = options.body;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.json);
  }

  const response = await fetch(`${_cvDefaults.apiBase}/api${endpoint}`, {
    ...options,
    headers,
    body,
  });

  // 204 No Content — no body to parse
  if (response.status === 204) return null;

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const err = new Error(data.message || `Request failed (${response.status})`);
    err.status = response.status;
    err.data   = data;
    throw err;
  }

  return data;
}


// =============================================================================
// FORMATTING HELPERS
// =============================================================================

/**
 * Format a number for display.
 *   1234     → "1,234"
 *   12400    → "12.4K"
 *   1500000  → "1.5M"
 */
function formatNumber(n) {
  if (typeof n !== 'number' || isNaN(n)) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 10_000)    return (n / 1_000).toFixed(1).replace(/\.0$/, '')     + 'K';
  return n.toLocaleString();
}

/**
 * Format bytes as a human-readable file size.
 *   1234567  → "1.2 MB"
 */
function formatFileSize(bytes) {
  if (!bytes || bytes < 0) return '—';
  if (bytes < 1024)              return `${bytes} B`;
  if (bytes < 1024 * 1024)      return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Format an ISO date string as relative time: "2 hours ago", "3 days ago".
 */
function formatRelativeDate(dateString) {
  if (!dateString) return '—';
  const date = new Date(dateString);
  const now = new Date();
  const sec = Math.floor((now - date) / 1000);
  const min = Math.floor(sec / 60);
  const hrs = Math.floor(min / 60);
  const days = Math.floor(hrs / 24);
  const months = Math.floor(days / 30);
  const years = Math.floor(days / 365);
  if (sec < 60) return 'Just now';
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;
  if (months < 12) return `${months} month${months === 1 ? '' : 's'} ago`;
  return `${years} year${years === 1 ? '' : 's'} ago`;
}

/**
 * Strip HTML tags from user content before rendering. Use with textContent to prevent XSS.
 */
function sanitizeText(str) {
  if (typeof str !== 'string') return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML.replace(/<[^>]*>/g, '').replace(/\0/g, '').trim();
}

/**
 * Show a toast notification. Simpler API: renderToast(message, type).
 * @param {string} message
 * @param {'success'|'error'|'info'|'warning'} [type='info']
 * @param {number} [duration=4500]
 */
function renderToast(message, type = 'info', duration = 4500) {
  return showToast(type, type === 'error' ? 'Error' : type === 'success' ? 'Success' : '', message, duration);
}

/**
 * Show a modal by ID.
 */
function showModal(modalId) {
  const el = document.getElementById(modalId);
  if (el) {
    el.classList.add('is-open');
    el.setAttribute('aria-hidden', 'false');
  }
}

/**
 * Hide a modal by ID.
 */
function hideModal(modalId) {
  const el = document.getElementById(modalId);
  if (el) {
    el.classList.remove('is-open');
    el.setAttribute('aria-hidden', 'true');
  }
}

/**
 * Debounce a function.
 */
function debounce(fn, delay) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

/**
 * Get URL query parameter by name.
 */
function getQueryParam(name) {
  return new URLSearchParams(window.location.search).get(name);
}

/**
 * Truncate text with ellipsis.
 */
function truncateText(str, maxLength) {
  if (typeof str !== 'string') return '';
  if (str.length <= maxLength) return str;
  return str.slice(0, maxLength - 3) + '...';
}

const SESSION_PREFIX = 'cv_';

/**
 * Store value in session (sessionStorage).
 */
function setSessionData(key, value) {
  try {
    sessionStorage.setItem(SESSION_PREFIX + key, JSON.stringify(value));
  } catch {}
}

/**
 * Retrieve value from session.
 */
function getSessionData(key) {
  try {
    const v = sessionStorage.getItem(SESSION_PREFIX + key);
    return v != null ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}

/**
 * Clear all session data (token, user, cv_* keys).
 */
function clearSession() {
  [sessionStorage, localStorage].forEach((s) => {
    s.removeItem('cv_token');
    s.removeItem('cv_user');
    s.removeItem('cv_remember');
    const keys = [];
    for (let i = 0; i < s.length; i++) keys.push(s.key(i));
    keys.filter((k) => k?.startsWith(SESSION_PREFIX)).forEach((k) => s.removeItem(k));
  });
}

/**
 * Format an ISO date string into a human-readable date.
 *   "2024-03-15T..." → "Mar 15, 2024"
 */
function formatDate(dateString) {
  if (!dateString) return '—';
  return new Date(dateString).toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric',
  });
}

/**
 * Escape HTML to safely insert untrusted text into innerHTML.
 */
function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = String(str ?? '');
  return d.innerHTML;
}


// =============================================================================
// TOAST NOTIFICATION SYSTEM
// Requires a <div id="toast-container" class="toast-container"> in the page.
// =============================================================================

const TOAST_ICONS = {
  success: '✓',
  error:   '✕',
  info:    'ℹ',
  warning: '⚠',
};

/**
 * Display a toast notification.
 *
 * @param {'success'|'error'|'info'|'warning'} type
 * @param {string} title    - bold heading line
 * @param {string} [message] - optional body text
 * @param {number} [duration] - auto-dismiss in ms (0 = manual dismiss only)
 */
function showToast(type = 'info', title = '', message = '', duration = 4500) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  toast.setAttribute('role', 'alert');
  toast.setAttribute('aria-live', 'polite');

  toast.innerHTML = `
    <span class="toast__icon" aria-hidden="true">${TOAST_ICONS[type] ?? TOAST_ICONS.info}</span>
    <div class="toast__body">
      ${title   ? `<p class="toast__title">${escapeHtml(title)}</p>`     : ''}
      ${message ? `<p class="toast__message">${escapeHtml(message)}</p>` : ''}
    </div>
    <button class="toast__close" aria-label="Dismiss notification">&times;</button>
  `;

  const dismiss = () => {
    toast.classList.add('toast--leaving');
    // Remove from DOM after exit animation completes
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
    // Failsafe removal in case animationend never fires
    setTimeout(() => toast.remove(), 800);
  };

  toast.querySelector('.toast__close').addEventListener('click', dismiss);
  container.appendChild(toast);

  if (duration > 0) setTimeout(dismiss, duration);

  return toast;
}


// =============================================================================
// SKELETON LOADERS
// =============================================================================

/**
 * Fill a container with N script card skeletons while data loads.
 * Call this immediately, then replace innerHTML with real cards when data arrives.
 */
function showSkeletons(container, count = 6) {
  if (!container) return;
  container.innerHTML = Array.from({ length: count }, () => `
    <div class="skeleton-card" aria-hidden="true">
      <div class="skeleton skeleton--thumb"></div>
      <div style="display:flex;flex-direction:column;gap:0.5rem;padding-top:0.5rem">
        <div class="skeleton skeleton--text" style="width:75%"></div>
        <div class="skeleton skeleton--text" style="width:50%"></div>
        <div style="display:flex;gap:0.5rem;margin-top:0.25rem">
          <div class="skeleton skeleton--badge"></div>
          <div class="skeleton skeleton--badge"></div>
        </div>
        <div class="skeleton skeleton--text" style="width:35%;margin-top:0.25rem"></div>
      </div>
    </div>
  `).join('');
}


// =============================================================================
// BADGE RENDERER
// =============================================================================

const BADGE_TYPE_MAP = {
  // voice_type → badge variant
  SATB: 'voice', SSA: 'voice', TTB: 'voice', SSAA: 'voice', Unison: 'voice', Other: '',
  // genre → badge variant
  Gospel: 'genre', Classical: 'genre', Contemporary: 'genre',
  Hymn: 'genre', Afrobeats: 'genre',
  // occasion → badge variant
  Christmas: 'occasion', Easter: 'occasion', General: 'occasion',
  Funeral: 'occasion', Wedding: 'occasion',
};

/**
 * Returns badge HTML string.
 * @param {string} text   - badge label
 * @param {string} [type] - badge variant suffix (voice, genre, occasion) or auto-detected
 */
function renderBadge(text, type) {
  const variant = type ?? BADGE_TYPE_MAP[text] ?? '';
  const cls = variant ? `badge badge--${variant}` : 'badge';
  return `<span class="${cls}">${escapeHtml(text)}</span>`;
}


// =============================================================================
// SCRIPT CARD RENDERER
// =============================================================================

/**
 * Returns the full HTML string for a script card.
 * @param {object} script - API script object
 * @param {string} [linkBase] - base path for detail link, default '/script.html'
 */
function renderScriptCard(script, linkBase = 'script.html') {
  const profile  = script.profiles ?? {};
  const composer = script.composer ? ` — ${escapeHtml(script.composer)}` : '';

  return `
    <article class="card card-script" role="listitem">
      <a href="${linkBase}?id=${escapeHtml(script.id)}" class="card-script__link" aria-label="View ${escapeHtml(script.title)}">
        <div class="card-script__thumb" aria-hidden="true">
          <span class="card-script__filetype">${escapeHtml(script.file_type?.toUpperCase() ?? 'PDF')}</span>
        </div>
      </a>
      <div class="card-script__meta">
        <a href="${linkBase}?id=${escapeHtml(script.id)}" class="card-script__title-link">
          <h3 class="card-script__title">${escapeHtml(script.title)}</h3>
        </a>
        ${composer ? `<p class="card-script__composer">${composer.slice(4)}</p>` : ''}
        <div class="card-script__tags">
          ${script.voice_type ? renderBadge(script.voice_type) : ''}
          ${script.genre      ? renderBadge(script.genre)      : ''}
          ${script.occasion && script.occasion !== 'General' ? renderBadge(script.occasion) : ''}
        </div>
        <div class="card-script__stats">
          <span title="Downloads">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/>
            </svg>
            ${formatNumber(script.downloads ?? 0)}
          </span>
          ${profile.username ? `<span class="dot-sep">${escapeHtml(profile.username)}</span>` : ''}
          <span style="margin-left:auto">${escapeHtml(script.file_type?.toUpperCase() ?? '')}</span>
        </div>
      </div>
    </article>
  `;
}


// =============================================================================
// INTERSECTION OBSERVER HELPERS
// =============================================================================

/**
 * Observe an element and call callback when it enters the viewport.
 * Unobserves after the first trigger by default (once: true).
 *
 * @param {Element}  el
 * @param {function} callback  - receives the IntersectionObserverEntry
 * @param {object}   [options]
 * @param {number}   [options.threshold=0.15]
 * @param {string}   [options.rootMargin='0px']
 * @param {boolean}  [options.once=true]
 */
function observeElement(el, callback, options = {}) {
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        callback(entry);
        if (options.once !== false) io.unobserve(entry.target);
      });
    },
    {
      threshold:   options.threshold   ?? 0.15,
      rootMargin:  options.rootMargin  ?? '0px',
    }
  );
  io.observe(el);
  return io;
}

/**
 * Add scroll-reveal to all elements matching a selector.
 * Elements start invisible (via CSS) and get .is-visible when scrolled into view.
 *
 * CSS required:
 *   .reveal { opacity:0; transform:translateY(20px); transition: 0.6s ease; }
 *   .reveal--visible { opacity:1; transform:translateY(0); }
 */
function initReveal(selector = '.reveal', root = document) {
  root.querySelectorAll(selector).forEach((el, i) => {
    // Stagger delay: each element gets +80ms relative to siblings in the same parent
    const siblings = Array.from(el.parentElement?.querySelectorAll(selector) ?? []);
    const idx = siblings.indexOf(el);
    if (idx > 0) el.style.transitionDelay = `${idx * 80}ms`;

    observeElement(el, () => el.classList.add('reveal--visible'), { threshold: 0.1 });
  });
}


// =============================================================================
// ANIMATED COUNTER
// =============================================================================

/**
 * Animate a number from 0 to `target` over `duration` ms using easeOutCubic.
 * Updates el.textContent with formatNumber() on each frame.
 *
 * @param {Element} el       - element whose textContent will be updated
 * @param {number}  target   - final numeric value
 * @param {number}  [duration=1800] - animation duration in ms
 */
function animateCounter(el, target, duration = 1800) {
  if (!el || typeof target !== 'number') return;
  const start = performance.now();

  function tick(now) {
    const elapsed  = now - start;
    const progress = Math.min(elapsed / duration, 1);
    // easeOutCubic — fast start, slow end — feels satisfying for counters
    const eased    = 1 - Math.pow(1 - progress, 3);
    const current  = Math.round(target * eased);

    el.textContent = formatNumber(current);
    if (progress < 1) requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}


// =============================================================================
// NAV SCROLL EFFECT
// =============================================================================

/**
 * Add/remove .is-scrolled on the navbar element based on scroll position.
 * The CSS for .navbar.is-scrolled should intensify the frosted glass effect.
 *
 * @param {Element} navEl    - the <header> / nav element
 * @param {number}  [threshold=60] - scroll Y in px before class is added
 */
function initNavScroll(navEl, threshold = 60) {
  if (!navEl) return;

  const update = () => {
    navEl.classList.toggle('is-scrolled', window.scrollY > threshold);
  };

  window.addEventListener('scroll', update, { passive: true });
  update(); // run once on init
}


// =============================================================================
// MOBILE MENU TOGGLE
// =============================================================================

/**
 * Wire up a hamburger button to show/hide a nav drawer.
 *
 * @param {string} toggleSel   - selector for the toggle button
 * @param {string} drawerSel   - selector for the nav drawer element
 */
function initMobileMenu(toggleSel = '#nav-toggle', drawerSel = '#nav-drawer') {
  const toggle = document.querySelector(toggleSel);
  const drawer = document.querySelector(drawerSel);
  if (!toggle || !drawer) return;

  toggle.addEventListener('click', () => {
    const isOpen = drawer.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', String(isOpen));
    document.body.classList.toggle('nav-open', isOpen);
  });

  // Close on outside click
  document.addEventListener('click', (e) => {
    if (!drawer.contains(e.target) && !toggle.contains(e.target)) {
      drawer.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('nav-open');
    }
  });

  // Close on Escape
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      drawer.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('nav-open');
    }
  });
}


// =============================================================================
// REDIRECT HELPERS
// =============================================================================

function redirectTo(path) { window.location.href = path; }

/** Redirect to login, appending current page as ?next= for post-login redirect */
function requireAuth(redirectPath = 'login.html') {
  if (!isAuthenticated()) {
    redirectTo(`${redirectPath}?next=${encodeURIComponent(window.location.pathname)}`);
    return false;
  }
  return true;
}


// =============================================================================
// UPDATE NAV FOR AUTH STATE
// Call after page load to show/hide Login vs. user avatar in the nav.
// =============================================================================

function updateNavAuthState() {
  const loginLink    = document.getElementById('nav-login');
  const registerLink = document.getElementById('nav-register');
  const userMenu     = document.getElementById('nav-user-menu');
  const userNameEl   = document.getElementById('nav-username');

  if (isAuthenticated()) {
    loginLink?.classList.add('hidden');
    registerLink?.classList.add('hidden');
    userMenu?.classList.remove('hidden');
    if (userNameEl) {
      const user = getUser();
      userNameEl.textContent = user?.username ?? 'My Account';
    }
    if (userMenu && !document.getElementById('nav-bell')) {
      userMenu.insertAdjacentHTML('afterbegin', `
        <div class="nav-bell" id="nav-bell">
          <button class="nav-bell__btn" id="nav-bell-btn" type="button"
                  aria-label="Notifications" aria-haspopup="true" aria-expanded="false">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"/>
              <path d="M13.73 21a2 2 0 01-3.46 0"/>
            </svg>
            <span class="nav-bell__badge" id="nav-bell-badge"></span>
          </button>
          <div class="nav-notif-dropdown" id="nav-notif-dropdown" role="dialog" aria-label="Notifications">
            <div class="nav-notif-dropdown__header">
              <span>Notifications</span>
              <button class="nav-notif-dropdown__mark-all" id="nav-notif-mark-all" type="button">Mark all read</button>
            </div>
            <div class="nav-notif-list" id="nav-notif-list"></div>
          </div>
        </div>
      `);
      Promise.resolve().then(initNotificationBell);
    }
  } else {
    loginLink?.classList.remove('hidden');
    registerLink?.classList.remove('hidden');
    userMenu?.classList.add('hidden');
  }
}

function initNotificationBell() {
  const bell       = document.getElementById('nav-bell');
  const btn        = document.getElementById('nav-bell-btn');
  const badge      = document.getElementById('nav-bell-badge');
  const dropdown   = document.getElementById('nav-notif-dropdown');
  const list       = document.getElementById('nav-notif-list');
  const markAllBtn = document.getElementById('nav-notif-mark-all');
  if (!bell || !btn || !window.CV?.api?.notifications) return;

  let _open = false;
  let _pollTimer = null;

  const NOTIF_ICONS = {
    comment: '💬', rating: '⭐', review: '📝',
    bookmark: '🔖', download: '⬇️', system: '🔔',
  };

  async function loadBadge() {
    try {
      const data = await window.CV.api.notifications.getUnreadCount();
      const count = (typeof data === 'number' ? data : data?.count) ?? 0;
      badge.textContent = count > 99 ? '99+' : String(count || '');
      badge.classList.toggle('visible', count > 0);
    } catch { /* silent */ }
  }

  function renderItem(n) {
    const icon   = NOTIF_ICONS[n.type] ?? '🔔';
    const actor  = n.actor?.username
      ? `<strong>${escapeHtml(n.actor.username)}</strong>`
      : 'Someone';
    const msgs = {
      comment:  `${actor} commented on your script`,
      rating:   `${actor} rated your script`,
      review:   `${actor} reviewed your script`,
      bookmark: `${actor} bookmarked your script`,
      download: `${actor} downloaded your script`,
      system:   escapeHtml(n.data?.message ?? 'System notification'),
    };
    const text        = msgs[n.type] ?? 'New notification';
    const titleSuffix = n.data?.script_title
      ? ` <em>"${escapeHtml(n.data.script_title)}"</em>` : '';
    return `
      <div class="nav-notif-item${n.read ? '' : ' is-unread'}"
           data-id="${escapeHtml(String(n.id))}"
           data-entity-type="${escapeHtml(n.entity_type ?? '')}"
           data-entity-id="${escapeHtml(n.entity_id ?? '')}">
        <div class="nav-notif-item__icon" aria-hidden="true">${icon}</div>
        <div class="nav-notif-item__body">
          <div class="nav-notif-item__text">${text}${titleSuffix}</div>
          <div class="nav-notif-item__time">${formatRelativeDate(n.created_at)}</div>
        </div>
      </div>`;
  }

  async function loadNotifications() {
    list.innerHTML = '<div class="nav-notif-empty">Loading…</div>';
    try {
      const data  = await window.CV.api.notifications.list({ limit: 15 });
      const items = Array.isArray(data) ? data : (data?.notifications ?? []);
      if (!items.length) {
        list.innerHTML = '<div class="nav-notif-empty">No notifications yet</div>';
        return;
      }
      list.innerHTML = items.map(renderItem).join('');
      list.querySelectorAll('.nav-notif-item').forEach((el) => {
        el.addEventListener('click', () => handleItemClick(el));
      });
    } catch {
      list.innerHTML = '<div class="nav-notif-empty">Could not load notifications</div>';
    }
  }

  async function handleItemClick(el) {
    const { id, entityType, entityId } = el.dataset;
    el.classList.remove('is-unread');
    try { await window.CV.api.notifications.markRead(id); } catch { /* silent */ }
    await loadBadge();
    if (entityType === 'script' && entityId) {
      const prefix = window.location.pathname.includes('/pages/') ? '' : 'pages/';
      window.location.href = `${prefix}script-detail.html?id=${encodeURIComponent(entityId)}`;
    }
    closeDropdown();
  }

  function openDropdown() {
    dropdown.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
    _open = true;
    loadNotifications();
  }

  function closeDropdown() {
    dropdown.classList.remove('is-open');
    btn.setAttribute('aria-expanded', 'false');
    _open = false;
  }

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    _open ? closeDropdown() : openDropdown();
  });

  document.addEventListener('click', (e) => {
    if (_open && !bell.contains(e.target)) closeDropdown();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && _open) closeDropdown();
  });

  markAllBtn?.addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      await window.CV.api.notifications.markAllRead();
      badge.textContent = '';
      badge.classList.remove('visible');
      list.querySelectorAll('.nav-notif-item').forEach((el) => el.classList.remove('is-unread'));
    } catch { /* silent */ }
  });

  loadBadge();
  _pollTimer = setInterval(loadBadge, 60_000);
  window.addEventListener('beforeunload', () => clearInterval(_pollTimer), { once: true });
}


// =============================================================================
// EXPORTS  (global namespace — no module bundler assumed)
// =============================================================================

window.CV = {
  ..._cvDefaults,
  // Auth
  getToken, clearToken, setSession, getUser, isAuthenticated,
  // API (legacy—prefer CV.api.auth, CV.api.scripts, CV.api.users)
  api,
  // Formatting
  formatNumber, formatFileSize, formatDate, formatRelativeDate, escapeHtml,
  // UI
  showToast, renderToast, showSkeletons, renderBadge, renderScriptCard,
  showModal, hideModal,
  // Helpers
  sanitizeText, debounce, getQueryParam, truncateText,
  setSessionData, getSessionData, clearSession,
  // Animations & observers
  observeElement, initReveal, animateCounter,
  // Navigation
  initNavScroll, initMobileMenu, updateNavAuthState, initNotificationBell,
  // Routing
  redirectTo, requireAuth,
};
