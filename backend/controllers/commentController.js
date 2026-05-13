'use strict';

/**
 * commentController.js
 * Handles comment CRUD for choir scripts.
 *
 * Routes:
 *   GET    /api/scripts/:id/comments           — list comments (public)
 *   POST   /api/scripts/:id/comments           — add comment (auth)
 *   DELETE /api/scripts/:id/comments/:cid      — delete own comment (auth)
 */

const { supabaseAdmin } = require('../config/supabase');
const { sendSuccess, sendError, sendCreated, sendNoContent } = require('../utils/apiResponse');
const { notify } = require('../services/notificationService');

const PAGE_LIMIT = 20;

// =============================================================================
// GET /api/scripts/:id/comments
// =============================================================================
async function getComments(req, res) {
  const { id } = req.params;
  const page  = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(50, parseInt(req.query.limit, 10) || PAGE_LIMIT);
  const offset = (page - 1) * limit;

  // Verify script exists and is published
  const { data: script, error: scriptErr } = await supabaseAdmin
    .from('scripts')
    .select('id, is_published')
    .eq('id', id)
    .single();

  if (scriptErr || !script) {
    return sendError(res, 'Script not found.', 404);
  }

  if (!script.is_published) {
    return sendError(res, 'Script not found.', 404);
  }

  // Fetch comments with author profile
  const { data: comments, error, count } = await supabaseAdmin
    .from('comments')
    .select(
      `id, body, created_at,
       profiles ( username, avatar_url )`,
      { count: 'exact' }
    )
    .eq('script_id', id)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    console.error('[getComments] DB error:', error);
    return sendError(res, 'Failed to load comments.', 500);
  }

  const total = count ?? 0;

  return sendSuccess(res, {
    comments: comments.map((c) => ({
      id:         c.id,
      body:       c.body,
      created_at: c.created_at,
      user: {
        username:   c.profiles?.username ?? 'Unknown',
        avatar_url: c.profiles?.avatar_url ?? null,
      },
    })),
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
  }, 'Comments retrieved.');
}

// =============================================================================
// POST /api/scripts/:id/comments
// =============================================================================
async function addComment(req, res) {
  const { id } = req.params;
  const userId = req.user.id;
  const { body } = req.validated; // sanitized by Joi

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
    return sendError(res, 'Cannot comment on an unpublished script.', 403);
  }

  // Insert comment
  const { data: comment, error } = await supabaseAdmin
    .from('comments')
    .insert({ script_id: id, user_id: userId, body })
    .select(`id, body, created_at, profiles ( username, avatar_url )`)
    .single();

  if (error) {
    console.error('[addComment] DB error:', error);
    return sendError(res, 'Failed to post comment.', 500);
  }

  // Notify script owner (fire-and-forget — never block the response)
  notify({
    userId:     script.user_id,
    actorId:    userId,
    type:       'comment',
    entityType: 'script',
    entityId:   id,
    data: {
      script_title:   script.title,
      actor_username: comment.profiles?.username ?? 'Someone',
      preview:        body.slice(0, 100),
    },
  });

  return sendCreated(res, {
    comment: {
      id:         comment.id,
      body:       comment.body,
      created_at: comment.created_at,
      user: {
        username:   comment.profiles?.username ?? 'Unknown',
        avatar_url: comment.profiles?.avatar_url ?? null,
      },
    },
  }, 'Comment posted.');
}

// =============================================================================
// DELETE /api/scripts/:id/comments/:cid
// =============================================================================
async function deleteComment(req, res) {
  const { id, cid } = req.params;
  const userId = req.user.id;

  // Fetch comment to verify authorship
  const { data: comment, error: fetchErr } = await supabaseAdmin
    .from('comments')
    .select('id, user_id, script_id')
    .eq('id', cid)
    .eq('script_id', id)
    .single();

  if (fetchErr || !comment) {
    return sendError(res, 'Comment not found.', 404);
  }

  if (comment.user_id !== userId) {
    return sendError(res, 'You can only delete your own comments.', 403);
  }

  const { error } = await supabaseAdmin
    .from('comments')
    .delete()
    .eq('id', cid);

  if (error) {
    console.error('[deleteComment] DB error:', error);
    return sendError(res, 'Failed to delete comment.', 500);
  }

  return sendNoContent(res);
}

module.exports = { getComments, addComment, deleteComment };
