'use strict';

/**
 * ratingController.js
 * Handles 1–5 star ratings for choir scripts.
 * One rating per (user, script) pair — upsertable.
 *
 * Routes:
 *   GET    /api/scripts/:id/ratings  — aggregate avg + count + caller's score (public)
 *   POST   /api/scripts/:id/ratings  — set / update rating (auth)
 *   DELETE /api/scripts/:id/ratings  — remove own rating (auth)
 */

const { supabaseAdmin } = require('../config/supabase');
const { sendSuccess, sendError, sendNoContent } = require('../utils/apiResponse');
const { notify } = require('../services/notificationService');

// =============================================================================
// Helpers
// =============================================================================

/**
 * Compute avg + count for a script from the ratings table.
 * Returns { avg: number|null, count: number }.
 */
async function computeAggregate(scriptId) {
  const { data, error } = await supabaseAdmin
    .from('ratings')
    .select('score')
    .eq('script_id', scriptId);

  if (error || !data) return { avg: null, count: 0 };

  const count = data.length;
  if (count === 0) return { avg: null, count: 0 };

  const sum = data.reduce((acc, r) => acc + r.score, 0);
  const avg = Math.round((sum / count) * 10) / 10; // one decimal place
  return { avg, count };
}

// =============================================================================
// GET /api/scripts/:id/ratings
// =============================================================================
async function getScriptRating(req, res) {
  const { id } = req.params;

  // Verify script exists
  const { data: script, error: scriptErr } = await supabaseAdmin
    .from('scripts')
    .select('id, is_published')
    .eq('id', id)
    .single();

  if (scriptErr || !script || !script.is_published) {
    return sendError(res, 'Script not found.', 404);
  }

  const { avg, count } = await computeAggregate(id);

  // Check caller's own rating (if authenticated)
  let userScore = null;
  const userId = req.user?.id;
  if (userId) {
    const { data: mine } = await supabaseAdmin
      .from('ratings')
      .select('score')
      .eq('script_id', id)
      .eq('user_id', userId)
      .single();

    if (mine) userScore = mine.score;
  }

  return sendSuccess(res, { avg, count, userScore }, 'Rating retrieved.');
}

// =============================================================================
// POST /api/scripts/:id/ratings
// =============================================================================
async function setRating(req, res) {
  const { id } = req.params;
  const userId = req.user.id;
  const { score } = req.validated; // integer 1–5 validated by Joi

  // Verify script exists and is published
  const { data: script, error: scriptErr } = await supabaseAdmin
    .from('scripts')
    .select('id, is_published, user_id, title')
    .eq('id', id)
    .single();

  if (scriptErr || !script) {
    return sendError(res, 'Script not found.', 404);
  }

  if (!script.is_published) {
    return sendError(res, 'Cannot rate an unpublished script.', 403);
  }

  // Check if this is a new rating (for notification dedup — only notify on first)
  const { data: existing } = await supabaseAdmin
    .from('ratings').select('id').eq('script_id', id).eq('user_id', userId).maybeSingle();

  // Upsert rating
  const { error } = await supabaseAdmin
    .from('ratings')
    .upsert(
      { script_id: id, user_id: userId, score },
      { onConflict: 'script_id,user_id' }
    );

  if (error) {
    console.error('[setRating] DB error:', error);
    return sendError(res, 'Failed to save rating.', 500);
  }

  const { avg, count } = await computeAggregate(id);

  // Notify script owner only on first-time rating (not on updates)
  if (!existing) {
    const { data: actorProfile } = await supabaseAdmin
      .from('profiles').select('username').eq('id', userId).single();

    notify({
      userId:     script.user_id,
      actorId:    userId,
      type:       'rating',
      entityType: 'script',
      entityId:   id,
      data: {
        script_title:   script.title,
        actor_username: actorProfile?.username ?? 'Someone',
        score,
      },
    });
  }

  return sendSuccess(res, { avg, count, userScore: score }, 'Rating saved.');
}

// =============================================================================
// DELETE /api/scripts/:id/ratings
// =============================================================================
async function deleteRating(req, res) {
  const { id } = req.params;
  const userId = req.user.id;

  const { error } = await supabaseAdmin
    .from('ratings')
    .delete()
    .eq('script_id', id)
    .eq('user_id', userId);

  if (error) {
    console.error('[deleteRating] DB error:', error);
    return sendError(res, 'Failed to remove rating.', 500);
  }

  return sendNoContent(res);
}

module.exports = { getScriptRating, setRating, deleteRating };
