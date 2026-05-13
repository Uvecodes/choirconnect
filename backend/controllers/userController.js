'use strict';

const { supabaseAdmin } = require('../config/supabase');
const { sendSuccess, sendError, sendCreated, sendNoContent } = require('../utils/apiResponse');
const { notify } = require('../services/notificationService');

// =============================================================================
// HELPERS
// =============================================================================

// Username in URLs must match the DB constraint exactly
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,30}$/;

// Validate and clamp pagination query params
function parsePagination(query, defaultLimit = 12) {
  const page  = Math.max(parseInt(query.page,  10) || 1,             1);
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || defaultLimit, 1), 20);
  return { page, limit, offset: (page - 1) * limit };
}

// Strip internal DB column from any script object returned from a join.
// Explicit column selects already exclude search_vector, but this guard
// ensures it can never leak even if a select string is edited in future.
function safeScript(script) {
  if (!script) return null;
  // eslint-disable-next-line no-unused-vars
  const { search_vector, ...safe } = script;
  return safe;
}

// =============================================================================
// CONTROLLERS
// =============================================================================

// ─── GET /api/users/:username  [public] ──────────────────────────────────────
// Returns a public user profile identified by username (never UUID in URL).
// Includes their published scripts, paginated.
async function getPublicProfile(req, res) {
  try {
    const { username } = req.params;

    // Reject obviously invalid usernames before touching the DB —
    // prevents log noise from scanners probing arbitrary paths.
    if (!USERNAME_PATTERN.test(username)) {
      return sendError(res, 'User not found.', 404);
    }

    // Fetch profile — username is stored lowercase, match case-insensitively
    const { data: profile, error: profileErr } = await supabaseAdmin
      .from('profiles')
      .select('id, username, full_name, avatar_url, bio, created_at')
      .eq('username', username.toLowerCase())
      .single();

    if (profileErr || !profile) {
      return sendError(res, 'User not found.', 404);
    }

    const { page, limit, offset } = parsePagination(req.query);

    // Fetch their published scripts — file_url deliberately excluded here.
    // Callers must use POST /api/scripts/:id/download to get the URL,
    // which logs the event and increments the counter.
    const { data: scripts, error: scriptsErr, count } = await supabaseAdmin
      .from('scripts')
      .select(
        `id, user_id, title, description, composer, arranger,
         voice_type, genre, occasion, language,
         file_type, file_size_bytes, downloads, created_at, updated_at`,
        { count: 'exact' }
      )
      .eq('user_id', profile.id)
      .eq('is_published', true)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (scriptsErr) {
      console.error('[getPublicProfile] Scripts fetch error:', scriptsErr.message);
      return sendError(res, 'Failed to retrieve profile.', 500);
    }

    return sendSuccess(
      res,
      {
        profile,
        scripts: scripts || [],
        total:   count ?? 0,
        page,
        limit,
        pages:   count != null ? Math.ceil(count / limit) : null,
      },
      'Profile retrieved.'
    );
  } catch (err) {
    console.error('[getPublicProfile] Unexpected error:', err.message);
    return sendError(res, 'Failed to retrieve profile.', 500);
  }
}

// ─── POST /api/users/me/bookmarks/:id  [protected] ───────────────────────────
// Adds a bookmark for the authenticated user.
// Idempotent: a duplicate insert (composite PK violation) returns 200, not 409/500.
async function addBookmark(req, res) {
  try {
    const scriptId = req.params.id;

    // Confirm the target script exists and is published before bookmarking.
    const { data: script, error: scriptErr } = await supabaseAdmin
      .from('scripts')
      .select('id, user_id, title')
      .eq('id', scriptId)
      .eq('is_published', true)
      .single();

    if (scriptErr || !script) {
      return sendError(res, 'Script not found.', 404);
    }

    const { error: insertErr } = await supabaseAdmin
      .from('bookmarks')
      .insert({ user_id: req.user.id, script_id: scriptId });

    if (insertErr) {
      if (insertErr.code === '23505') {
        return sendSuccess(res, { script_id: scriptId }, 'Script already bookmarked.');
      }
      console.error('[addBookmark] Insert error:', insertErr.message);
      return sendError(res, 'Failed to add bookmark.', 500);
    }

    // Notify script owner (fire-and-forget)
    const { data: actorProfile } = await supabaseAdmin
      .from('profiles').select('username').eq('id', req.user.id).single();

    notify({
      userId:     script.user_id,
      actorId:    req.user.id,
      type:       'bookmark',
      entityType: 'script',
      entityId:   scriptId,
      data: {
        script_title:   script.title,
        actor_username: actorProfile?.username ?? 'Someone',
      },
    });

    return sendCreated(res, { script_id: scriptId }, 'Bookmark added.');
  } catch (err) {
    console.error('[addBookmark] Unexpected error:', err.message);
    return sendError(res, 'Failed to add bookmark.', 500);
  }
}

// ─── DELETE /api/users/me/bookmarks/:id  [protected] ─────────────────────────
// Removes a bookmark. The WHERE clause includes user_id so a user can never
// delete another user's bookmark — even if they know the script UUID.
async function removeBookmark(req, res) {
  try {
    const scriptId = req.params.id;

    // .select() after .delete() returns the deleted rows, giving us a
    // reliable way to distinguish "deleted" from "didn't exist".
    const { data: deleted, error } = await supabaseAdmin
      .from('bookmarks')
      .delete()
      .eq('user_id',   req.user.id)   // ownership enforced at query level
      .eq('script_id', scriptId)
      .select('script_id');

    if (error) {
      console.error('[removeBookmark] Delete error:', error.message);
      return sendError(res, 'Failed to remove bookmark.', 500);
    }

    if (!deleted || deleted.length === 0) {
      return sendError(res, 'Bookmark not found.', 404);
    }

    return sendNoContent(res);
  } catch (err) {
    console.error('[removeBookmark] Unexpected error:', err.message);
    return sendError(res, 'Failed to remove bookmark.', 500);
  }
}

// ─── GET /api/users/me/bookmarks  [protected] ────────────────────────────────
// Returns the authenticated user's bookmarks with full script details.
// Data shape: { bookmarks: [{ bookmarked_at, script: {...} }], total, page, ... }
async function getMyBookmarks(req, res) {
  try {
    const { page, limit, offset } = parsePagination(req.query);

    // Join bookmarks → scripts → profiles (for uploader info on each script).
    // PostgREST join syntax: table_name!foreign_key_column(columns).
    const { data, error, count } = await supabaseAdmin
      .from('bookmarks')
      .select(
        `created_at,
         scripts!script_id (
           id, user_id, title, description, composer, arranger,
           voice_type, genre, occasion, language,
           file_url, file_type, file_size_bytes, downloads,
           is_published, created_at, updated_at,
           profiles!user_id ( username, avatar_url, full_name )
         )`,
        { count: 'exact' }
      )
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      console.error('[getMyBookmarks] Query error:', error.message);
      return sendError(res, 'Failed to retrieve bookmarks.', 500);
    }

    // Flatten: lift the nested scripts object to the top level
    // and strip any internal DB fields.
    const bookmarks = (data || []).map((row) => ({
      bookmarked_at: row.created_at,
      script:        safeScript(row.scripts),
    }));

    return sendSuccess(
      res,
      {
        bookmarks,
        total: count ?? 0,
        page,
        limit,
        pages: count != null ? Math.ceil(count / limit) : null,
      },
      'Bookmarks retrieved.'
    );
  } catch (err) {
    console.error('[getMyBookmarks] Unexpected error:', err.message);
    return sendError(res, 'Failed to retrieve bookmarks.', 500);
  }
}

// ─── GET /api/users/me/downloads  [protected] ────────────────────────────────
// Returns the authenticated user's download history, newest first.
// Includes lightweight script metadata for display purposes.
// Data shape: { downloads: [{ id, downloaded_at, script: {...} }], total, ... }
async function getMyDownloadHistory(req, res) {
  try {
    const { page, limit, offset } = parsePagination(req.query, 10);

    // Join downloads → scripts.
    // Returns one row per download event (a user can download the same script multiple times).
    const { data, error, count } = await supabaseAdmin
      .from('downloads')
      .select(
        `id, downloaded_at,
         scripts!script_id (
           id, title, composer, genre, voice_type, occasion,
           language, file_type, is_published
         )`,
        { count: 'exact' }
      )
      .eq('user_id', req.user.id)
      .order('downloaded_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      console.error('[getMyDownloadHistory] Query error:', error.message);
      return sendError(res, 'Failed to retrieve download history.', 500);
    }

    // Reshape: lift the nested scripts object to top level
    const downloads = (data || []).map((row) => ({
      id:            row.id,
      downloaded_at: row.downloaded_at,
      script:        row.scripts ?? null,
    }));

    return sendSuccess(
      res,
      {
        downloads,
        total: count ?? 0,
        page,
        limit,
        pages: count != null ? Math.ceil(count / limit) : null,
      },
      'Download history retrieved.'
    );
  } catch (err) {
    console.error('[getMyDownloadHistory] Unexpected error:', err.message);
    return sendError(res, 'Failed to retrieve download history.', 500);
  }
}

module.exports = {
  getPublicProfile,
  addBookmark,
  removeBookmark,
  getMyBookmarks,
  getMyDownloadHistory,
};
