'use strict';

const express        = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const {
  getPublicProfile,
  addBookmark,
  removeBookmark,
  getMyBookmarks,
  getMyDownloadHistory,
} = require('../controllers/userController');

const router = express.Router();

// =============================================================================
// ROUTE DEFINITIONS
//
// CRITICAL ordering rule: all /me/* static prefixes MUST come before /:username.
//
// Express matches routes top-to-bottom, so a request to GET /me/bookmarks
// would be consumed by GET /:username (with username = "me") if /:username
// were declared first — a silent, hard-to-debug bug.
//
// Correct order:
//   1.  /me/...    (protected, static prefix)
//   2.  /:username (public,    dynamic param — must be last)
// =============================================================================

// ─── Protected: current user's own data ──────────────────────────────────────

// GET  /api/users/me/bookmarks        — list bookmarked scripts (paginated)
//   Query params: page, limit
router.get('/me/bookmarks', authMiddleware, getMyBookmarks);

// POST /api/users/me/bookmarks/:id    — bookmark a script by script UUID
//   Idempotent: returns 200 if already bookmarked, 201 if newly created
router.post('/me/bookmarks/:id', authMiddleware, addBookmark);

// DELETE /api/users/me/bookmarks/:id  — remove a bookmark by script UUID
//   Returns 204 on success, 404 if bookmark doesn't exist
router.delete('/me/bookmarks/:id', authMiddleware, removeBookmark);

// GET /api/users/me/downloads         — paginated download history
//   Query params: page, limit
router.get('/me/downloads', authMiddleware, getMyDownloadHistory);

// ─── Public: user discovery ───────────────────────────────────────────────────

// GET  /api/users/:username   — public profile + published scripts (paginated)
//   :username is a display handle (not a UUID) so no internal IDs leak into URLs
//   Query params: page, limit
router.get('/:username', getPublicProfile);

module.exports = router;
