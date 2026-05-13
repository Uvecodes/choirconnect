/* =============================================================================
   browse.js — ChoirVault Browse / Search Page Logic
   Handles search, filters, Load More pagination, and bookmarks.
   Requires: utils.js, auth.js (if bookmarking)
   ============================================================================= */

'use strict';

(function (CV) {
  if (!CV) {
    console.error('[browse.js] window.CV not found. Ensure utils.js is loaded first.');
    return;
  }

  const LIMIT = 12;
  const DEBOUNCE_MS = 600;
  const VOICE_TYPES = ['SATB', 'SSA', 'TTB', 'SSAA', 'Unison', 'Other'];
  const GENRES = ['Gospel', 'Classical', 'Contemporary', 'Hymn', 'Afrobeats', 'Other'];
  const OCCASIONS = ['Christmas', 'Easter', 'General', 'Funeral', 'Wedding', 'Other'];
  const SORT_OPTIONS = [
    { value: 'newest', label: 'Newest' },
    { value: 'most_downloaded', label: 'Most Downloaded' },
    { value: 'relevance', label: 'Relevance' },
  ];
  const LANGUAGES = [
    '', 'English', 'Latin', 'French', 'Spanish', 'Igbo', 'Yoruba', 'Zulu', 'German', 'Italian', 'Portuguese',
  ].filter(Boolean);

  // ── Format relative date ──────────────────────────────────────────────────
  /**
   * Format an ISO date string as relative time: "2 days ago", "3 months ago".
   */
  CV.formatRelativeDate = function (dateString) {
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
  };

  // ── Build query string from filter state ────────────────────────────────────
  /**
   * @param {object} state - { search, voiceType, genre, occasion, language, sort, page }
   * @returns {string} - URL query string (without leading ?)
   */
  CV.buildQueryString = function (state) {
    const p = new URLSearchParams();
    if (state.search?.trim()) p.set('search', state.search.trim());
    if (state.voiceType) p.set('voice_type', state.voiceType);
    if (state.genre) p.set('genre', state.genre);
    if (state.occasion) p.set('occasion', state.occasion);
    if (state.language) p.set('language', state.language);
    p.set('sort', state.sort || 'newest');
    p.set('page', String(state.page || 1));
    p.set('limit', String(state.limit ?? LIMIT));
    return p.toString();
  };

  // ── Fetch scripts ──────────────────────────────────────────────────────────
  /**
   * @param {string} queryString - Built from buildQueryString
   * @param {boolean} append - If true, append to existing results; else replace
   * @returns {Promise<{ scripts, total, page, pages }>}
   */
  CV.fetchScripts = async function (queryString, append = false) {
    const params = Object.fromEntries(new URLSearchParams(queryString));
    const data = await CV.api.scripts.getAll(params);
    return {
      scripts: data?.scripts ?? [],
      total: data?.total ?? 0,
      page: data?.page ?? 1,
      pages: data?.pages ?? 1,
      append,
    };
  };

  // ── Toggle bookmark ─────────────────────────────────────────────────────────
  /**
   * Add or remove a bookmark.
   * @param {string} scriptId - Script UUID
   * @param {boolean} isBookmarked - Current state
   * @returns {Promise<boolean>} - New bookmarked state
   */
  CV.toggleBookmark = async function (scriptId, isBookmarked) {
    if (isBookmarked) {
      await CV.api.users.removeBookmark(scriptId);
      return false;
    } else {
      await CV.api.users.addBookmark(scriptId);
      return true;
    }
  };

  // ── Expose constants for browse page ────────────────────────────────────────
  CV.BROWSE = {
    LIMIT,
    DEBOUNCE_MS,
    VOICE_TYPES,
    GENRES,
    OCCASIONS,
    SORT_OPTIONS,
    LANGUAGES,
  };

})(window.CV);
