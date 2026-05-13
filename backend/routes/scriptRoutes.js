'use strict';

const express        = require('express');
const rateLimit      = require('express-rate-limit');
const authMiddleware           = require('../middleware/authMiddleware');
const { optionalAuth }         = require('../middleware/authMiddleware');
const { uploadSingle } = require('../middleware/uploadMiddleware');
const { validateBody, uploadScriptSchema, updateScriptSchema, commentSchema, ratingSchema, reviewSchema } = require('../middleware/validate');
const {
  uploadScript,
  getAllScripts,
  getScriptById,
  downloadScript,
  updateScript,
  deleteScript,
  getUserScripts,
  getStats,
} = require('../controllers/scriptController');
const { getComments, addComment, deleteComment } = require('../controllers/commentController');
const { getScriptRating, setRating, deleteRating } = require('../controllers/ratingController');
const { getReviews, upsertReview, deleteReview, getRelatedScripts } = require('../controllers/reviewController');

const router = express.Router();

// =============================================================================
// ROUTE DEFINITIONS
//
// CRITICAL ordering rule: all static paths MUST come before /:id.
// Express matches routes top-to-bottom, so GET /mine would be swallowed by
// GET /:id (with id = "mine") if /:id were declared first.
//
// Correct order:
//   1. Exact static paths  (/upload, /mine)
//   2. Parameterized paths (/:id, /:id/download)
//
// Auth-before-multer on uploads: authMiddleware runs before uploadSingle so
// unauthenticated requests are rejected before multer buffers the file —
// prevents wasting memory/bandwidth on anonymous large-file submissions.
// =============================================================================

// ─── Rate limiters ────────────────────────────────────────────────────────────
const searchLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many search requests. Please slow down.' },
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,  // 1 hour
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? req.ip,
  message: { success: false, message: 'Upload limit reached. Try again in an hour.' },
});

// ─── Public — no auth required ────────────────────────────────────────────────

// GET /api/scripts
//   Browse and search all published scripts.
//   Query params: search, voice_type, genre, occasion, language, sort, page, limit
router.get('/', searchLimiter, getAllScripts);

// ─── Protected — static paths (must be above /:id) ───────────────────────────

// POST /api/scripts/upload
//   Upload a new script (multipart/form-data).
//   File key:    "file"  — PDF, DOC, or DOCX, max 20 MB
//   Text fields: title, voice_type, genre, occasion
//                [description, composer, arranger, language]
router.post('/upload', authMiddleware, uploadLimiter, uploadSingle, validateBody(uploadScriptSchema), uploadScript);

// GET /api/scripts/mine
//   Returns all scripts (published + drafts) for the authenticated user.
//   Query params: page, limit
router.get('/mine', authMiddleware, getUserScripts);

// GET /api/scripts/stats
//   Public aggregate counts: { scripts, users, downloads }
//   Used by the landing page stats section.
router.get('/stats', getStats);

// ─── Public — parameterized paths ────────────────────────────────────────────

// GET /api/scripts/:id
//   Fetch a single published script with uploader profile.
router.get('/:id', getScriptById);

// ─── Protected — parameterized paths ─────────────────────────────────────────

// POST /api/scripts/:id/download
//   Log a download event; returns file_url for the frontend to initiate download.
router.post('/:id/download', authMiddleware, downloadScript);

// PUT /api/scripts/:id
//   Update script metadata only (owner only). File replacement not supported.
router.put('/:id', authMiddleware, validateBody(updateScriptSchema), updateScript);

// DELETE /api/scripts/:id
//   Delete script file from Storage + DB record (owner only, cascades to downloads/bookmarks).
router.delete('/:id', authMiddleware, deleteScript);

// ─── Comments ─────────────────────────────────────────────────────────────────

// GET    /api/scripts/:id/comments       — list comments (public, paginated)
// POST   /api/scripts/:id/comments       — post a comment (auth)
// DELETE /api/scripts/:id/comments/:cid  — delete own comment (auth)
router.get('/:id/comments', getComments);
router.post('/:id/comments', authMiddleware, validateBody(commentSchema), addComment);
router.delete('/:id/comments/:cid', authMiddleware, deleteComment);

// ─── Ratings ──────────────────────────────────────────────────────────────────

// GET    /api/scripts/:id/ratings  — get avg + count + caller's score (public; optionally auth)
// POST   /api/scripts/:id/ratings  — set / upsert rating 1–5 (auth)
// DELETE /api/scripts/:id/ratings  — remove own rating (auth)
router.get('/:id/ratings', optionalAuth, getScriptRating);
router.post('/:id/ratings', authMiddleware, validateBody(ratingSchema), setRating);
router.delete('/:id/ratings', authMiddleware, deleteRating);

// ─── Reviews ──────────────────────────────────────────────────────────────────

// GET    /api/scripts/:id/reviews           — list reviews (public, paginated)
// POST   /api/scripts/:id/reviews           — create or update own review (auth, upsert)
// DELETE /api/scripts/:id/reviews/:rid      — delete own review (auth)
router.get('/:id/reviews',         getReviews);
router.post('/:id/reviews',        authMiddleware, validateBody(reviewSchema), upsertReview);
router.delete('/:id/reviews/:rid', authMiddleware, deleteReview);

// ─── Related ──────────────────────────────────────────────────────────────────

// GET /api/scripts/:id/related — similar scripts by genre/voice_type (public)
router.get('/:id/related', getRelatedScripts);

module.exports = router;
