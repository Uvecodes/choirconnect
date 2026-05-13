'use strict';

/**
 * reviewController.js
 * Written reviews for choir scripts — one per (user, script), upsertable.
 * Distinct from the quick 1-5 star widget (ratings table).
 * Each review includes a score (1–5) + required body text.
 *
 * Routes:
 *   GET    /api/scripts/:id/reviews         — list reviews, paginated (public)
 *   POST   /api/scripts/:id/reviews         — create / update own review (auth)
 *   DELETE /api/scripts/:id/reviews/:rid    — delete own review (auth)
 */

const { supabaseAdmin } = require('../config/supabase');
const { sendSuccess, sendError, sendCreated, sendNoContent } = require('../utils/apiResponse');
const { notify } = require('../services/notificationService');

// =============================================================================
// GET /api/scripts/:id/reviews
// =============================================================================
async function getReviews(req, res) {
  try {
    const { id } = req.params;
    const page  = Math.max(parseInt(req.query.page,  10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 50);
    const offset = (page - 1) * limit;

    const { data: script } = await supabaseAdmin
      .from('scripts').select('id, is_published').eq('id', id).single();

    if (!script?.is_published) return sendError(res, 'Script not found.', 404);

    const { data: reviews, error, count } = await supabaseAdmin
      .from('reviews')
      .select(
        `id, score, body, created_at, updated_at,
         profiles!user_id ( username, avatar_url )`,
        { count: 'exact' }
      )
      .eq('script_id', id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      console.error('[getReviews] DB error:', error.message);
      return sendError(res, 'Failed to load reviews.', 500);
    }

    const total = count ?? 0;
    return sendSuccess(res, {
      reviews: reviews ?? [],
      total,
      page,
      limit,
      pages: Math.ceil(total / limit) || 1,
    }, 'Reviews retrieved.');
  } catch (err) {
    console.error('[getReviews] Error:', err.message);
    return sendError(res, 'Failed to load reviews.', 500);
  }
}

// =============================================================================
// POST /api/scripts/:id/reviews  — create or update (upsert)
// =============================================================================
async function upsertReview(req, res) {
  try {
    const { id }  = req.params;
    const userId  = req.user.id;
    const { score, body } = req.validated;

    const { data: script } = await supabaseAdmin
      .from('scripts')
      .select('id, is_published, user_id, title')
      .eq('id', id).single();

    if (!script?.is_published) return sendError(res, 'Script not found.', 404);

    const { data: existing } = await supabaseAdmin
      .from('reviews').select('id').eq('script_id', id).eq('user_id', userId).maybeSingle();

    const isNew = !existing;

    const { data: review, error } = await supabaseAdmin
      .from('reviews')
      .upsert(
        { user_id: userId, script_id: id, score, body },
        { onConflict: 'user_id,script_id' }
      )
      .select(`id, score, body, created_at, updated_at,
               profiles!user_id ( username, avatar_url )`)
      .single();

    if (error || !review) {
      console.error('[upsertReview] DB error:', error?.message);
      return sendError(res, 'Failed to save review.', 500);
    }

    // Fetch actor username for notification
    const { data: actorProfile } = await supabaseAdmin
      .from('profiles').select('username').eq('id', userId).single();

    // Notify script owner (fire-and-forget)
    if (isNew) {
      notify({
        userId:     script.user_id,
        actorId:    userId,
        type:       'review',
        entityType: 'script',
        entityId:   id,
        data: {
          script_title:   script.title,
          actor_username: actorProfile?.username ?? 'Someone',
          score,
        },
      });
    }

    return isNew
      ? sendCreated(res, { review }, 'Review submitted.')
      : sendSuccess(res, { review }, 'Review updated.');
  } catch (err) {
    console.error('[upsertReview] Error:', err.message);
    return sendError(res, 'Failed to save review.', 500);
  }
}

// =============================================================================
// DELETE /api/scripts/:id/reviews/:rid
// =============================================================================
async function deleteReview(req, res) {
  try {
    const { id, rid } = req.params;
    const userId = req.user.id;

    const { data: review } = await supabaseAdmin
      .from('reviews').select('id, user_id').eq('id', rid).eq('script_id', id).maybeSingle();

    if (!review)          return sendError(res, 'Review not found.', 404);
    if (review.user_id !== userId) return sendError(res, 'Not your review.', 403);

    const { error } = await supabaseAdmin.from('reviews').delete().eq('id', rid);
    if (error) {
      console.error('[deleteReview] DB error:', error.message);
      return sendError(res, 'Failed to delete review.', 500);
    }

    return sendNoContent(res);
  } catch (err) {
    console.error('[deleteReview] Error:', err.message);
    return sendError(res, 'Failed to delete review.', 500);
  }
}

// =============================================================================
// GET /api/scripts/:id/related
// Returns up to 6 scripts sharing genre or voice_type (excludes current script).
// =============================================================================
async function getRelatedScripts(req, res) {
  try {
    const { id } = req.params;

    const { data: script } = await supabaseAdmin
      .from('scripts')
      .select('id, genre, voice_type, user_id, is_published')
      .eq('id', id).single();

    if (!script?.is_published) return sendError(res, 'Script not found.', 404);

    // Fetch up to 12 candidates sharing genre OR voice_type, score by match quality
    const { data: candidates } = await supabaseAdmin
      .from('scripts')
      .select(`id, title, composer, genre, voice_type, file_type, downloads, created_at,
               profiles!user_id ( username, avatar_url )`)
      .eq('is_published', true)
      .neq('id', id)
      .or(`genre.eq.${script.genre ?? 'none'},voice_type.eq.${script.voice_type ?? 'none'}`)
      .order('downloads', { ascending: false })
      .limit(12);

    // Sort: both match first, then single-attribute match
    const ranked = (candidates ?? []).sort((a, b) => {
      const aScore = (a.genre === script.genre ? 1 : 0) + (a.voice_type === script.voice_type ? 1 : 0);
      const bScore = (b.genre === script.genre ? 1 : 0) + (b.voice_type === script.voice_type ? 1 : 0);
      return bScore - aScore;
    }).slice(0, 6);

    return sendSuccess(res, { scripts: ranked }, 'Related scripts retrieved.');
  } catch (err) {
    console.error('[getRelatedScripts] Error:', err.message);
    return sendError(res, 'Failed to load related scripts.', 500);
  }
}

module.exports = { getReviews, upsertReview, deleteReview, getRelatedScripts };
