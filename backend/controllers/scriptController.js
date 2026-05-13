'use strict';

const Joi = require('joi');
const { supabaseAdmin }                          = require('../config/supabase');
const { sendSuccess, sendError, sendCreated, sendNoContent } = require('../utils/apiResponse');
const { generateSafeFileName, uploadFile, deleteFile, createSignedUrl } = require('../services/storageService');
const { searchScripts }                          = require('../services/searchService');

// =============================================================================
// SANITIZATION
// =============================================================================

function sanitize(str) {
  if (typeof str !== 'string') return str;
  return str.trim().replace(/<[^>]*>/g, '').replace(/\0/g, '');
}

// =============================================================================
// JOI SCHEMAS
// =============================================================================

const VOICE_TYPES = ['SATB', 'SSA', 'TTB', 'SSAA', 'Unison', 'Other'];
const GENRES      = ['Gospel', 'Classical', 'Contemporary', 'Hymn', 'Afrobeats', 'Other'];
const OCCASIONS   = ['Christmas', 'Easter', 'General', 'Funeral', 'Wedding', 'Other'];

// =============================================================================
// RESPONSE SHAPER
// Strips internal DB fields (search_vector) from all outgoing script objects.
// =============================================================================

function safeScript(script) {
  if (!script) return null;
  // eslint-disable-next-line no-unused-vars
  const { search_vector, ...safe } = script;
  return safe;
}

// =============================================================================
// OWNERSHIP GUARD
// Fetches a script row and returns 403 if the requesting user doesn't own it.
// Returns { script } on success, or calls sendError and returns { error: true }.
// =============================================================================

async function assertOwnership(req, res, scriptId) {
  const { data: script, error } = await supabaseAdmin
    .from('scripts')
    .select('*')
    .eq('id', scriptId)
    .single();

  if (error || !script) {
    sendError(res, 'Script not found.', 404);
    return { error: true };
  }

  if (script.user_id !== req.user.id) {
    sendError(res, 'You do not have permission to modify this script.', 403);
    return { error: true };
  }

  return { script };
}

// =============================================================================
// CONTROLLERS
// =============================================================================

// ─── POST /api/scripts/upload  [protected] ───────────────────────────────────
// Flow: auth → multer (size + MIME + ext) → magic bytes → Joi → Storage → DB
// If Storage succeeds but DB fails, the orphaned file is deleted (rollback).
async function uploadScript(req, res) {
  // 1. multer already ran — ensure a file was actually attached
  if (!req.file) {
    return sendError(res, 'No file uploaded. Use form-data with key "file".', 400);
  }

  // 2. Magic bytes verified by uploadMiddleware

  // 3. Metadata from validate middleware (req.validated)
  const value = req.validated;
  const meta = {
    title:       sanitize(value.title),
    description: value.description ? sanitize(value.description) : null,
    composer:    value.composer    ? sanitize(value.composer)    : null,
    arranger:    value.arranger    ? sanitize(value.arranger)    : null,
    voice_type:  value.voice_type,
    genre:       value.genre,
    occasion:    value.occasion,
    language:    sanitize(value.language || 'English'),
  };

  // Derive file_type from MIME (not from filename — safer)
  const MIME_TO_TYPE = {
    'application/pdf':    'pdf',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  };

  const fileType = MIME_TO_TYPE[req.file.mimetype] || 'pdf';

  // 5. Generate a safe, unique storage path (never includes original filename)
  const safeStoragePath = generateSafeFileName(req.file.originalname, req.user.id, req.file.mimetype);

  let fileUrl, storagePath;

  try {
    // 6. Upload buffer to Supabase Storage
    ({ publicUrl: fileUrl, storagePath } = await uploadFile(req.file.buffer, safeStoragePath, req.file.mimetype));
  } catch (storageErr) {
    console.error('[uploadScript] Storage error:', storageErr.message);
    return sendError(res, 'File upload failed. Please try again.', 500);
  }

  // 7. Persist metadata to DB
  const { data: script, error: dbErr } = await supabaseAdmin
    .from('scripts')
    .insert({
      user_id:         req.user.id,
      title:           meta.title,
      description:     meta.description,
      composer:        meta.composer,
      arranger:        meta.arranger,
      voice_type:      meta.voice_type,
      genre:           meta.genre,
      occasion:        meta.occasion,
      language:        meta.language,
      file_url:        fileUrl,
      storage_path:    storagePath,   // used for signed URL generation on download
      file_type:       fileType,
      file_size_bytes: req.file.size,
      is_published:    true,
    })
    .select()
    .single();

  if (dbErr || !script) {
    console.error('[uploadScript] DB insert error:', dbErr?.message);

    // Rollback: delete the orphaned file from Storage
    await supabaseAdmin.storage.from(process.env.SUPABASE_STORAGE_BUCKET || 'choir-scripts')
      .remove([safeStoragePath])
      .catch((e) => console.error('[uploadScript] Rollback delete failed:', e.message));

    return sendError(res, 'Failed to save script. Please try again.', 500);
  }

  return sendCreated(res, safeScript(script), 'Script uploaded successfully.');
}

// ─── GET /api/scripts  [public] ──────────────────────────────────────────────
// Accepts: ?search=&voice_type=&genre=&occasion=&language=&sort=&page=&limit=
async function getAllScripts(req, res) {
  try {
    const { search, voice_type, genre, occasion, language, sort, page, limit } = req.query;

    const result = await searchScripts({
      query:   search  || '',
      filters: { voice_type, genre, occasion, language },
      sort:    sort    || 'newest',
      page:    page    || 1,
      limit:   limit   || 10,
    });

    return sendSuccess(res, result, 'Scripts retrieved.');
  } catch (err) {
    console.error('[getAllScripts] Error:', err.message);
    return sendError(res, 'Failed to retrieve scripts.', 500);
  }
}

// ─── GET /api/scripts/mine  [protected] ──────────────────────────────────────
// Returns all scripts (published + drafts) belonging to the authenticated user.
async function getUserScripts(req, res) {
  try {
    const page  = Math.max(parseInt(req.query.page,  10) || 1,  1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 20);
    const offset = (page - 1) * limit;

    const { data: scripts, error, count } = await supabaseAdmin
      .from('scripts')
      .select(
        `id, user_id, title, description, composer, arranger,
         voice_type, genre, occasion, language,
         file_url, file_type, file_size_bytes,
         downloads, is_published, created_at, updated_at`,
        { count: 'exact' }
      )
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      console.error('[getUserScripts] DB error:', error.message);
      return sendError(res, 'Failed to retrieve your scripts.', 500);
    }

    return sendSuccess(res, {
      scripts: (scripts || []).map(safeScript),
      total:   count ?? 0,
      page,
      limit,
      pages:   count != null ? Math.ceil(count / limit) : null,
    }, 'Your scripts retrieved.');
  } catch (err) {
    console.error('[getUserScripts] Error:', err.message);
    return sendError(res, 'Failed to retrieve your scripts.', 500);
  }
}

// ─── GET /api/scripts/:id  [public] ──────────────────────────────────────────
// Returns a single published script with uploader profile attached.
async function getScriptById(req, res) {
  try {
    const { id } = req.params;

    const { data: script, error } = await supabaseAdmin
      .from('scripts')
      .select(
        `id, user_id, title, description, composer, arranger,
         voice_type, genre, occasion, language,
         file_url, file_type, file_size_bytes,
         downloads, is_published, created_at, updated_at,
         profiles!user_id ( username, avatar_url, full_name )`
      )
      .eq('id', id)
      .eq('is_published', true)
      .single();

    if (error || !script) {
      return sendError(res, 'Script not found.', 404);
    }

    return sendSuccess(res, safeScript(script), 'Script retrieved.');
  } catch (err) {
    console.error('[getScriptById] Error:', err.message);
    return sendError(res, 'Failed to retrieve script.', 500);
  }
}

// ─── POST /api/scripts/:id/download  [protected] ─────────────────────────────
// Logs the download event; the on_download_inserted trigger auto-increments
// scripts.downloads — no manual UPDATE needed here.
async function downloadScript(req, res) {
  try {
    const { id } = req.params;

    // Verify the script exists and is published before logging
    const { data: script, error: fetchErr } = await supabaseAdmin
      .from('scripts')
      .select('id, file_url, storage_path, file_type, title, is_published')
      .eq('id', id)
      .eq('is_published', true)
      .single();

    if (fetchErr || !script) {
      return sendError(res, 'Script not found.', 404);
    }

    // Deduplication: only log one download per user per script per 24 hours.
    // Prevents counter inflation from a single user hammering the endpoint.
    const windowStart = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: recentDownload } = await supabaseAdmin
      .from('downloads')
      .select('id')
      .eq('user_id', req.user.id)
      .eq('script_id', id)
      .gte('downloaded_at', windowStart)
      .maybeSingle();

    if (!recentDownload) {
      const { error: logErr } = await supabaseAdmin
        .from('downloads')
        .insert({ user_id: req.user.id, script_id: id });

      if (logErr) {
        // Log but don't block the download — analytics failure shouldn't gate access
        console.error('[downloadScript] Download log error:', logErr.message);
      }
    }

    // Generate a short-lived signed URL (60 s).
    // Falls back to file_url for legacy rows that predate the storage_path column.
    // Signed URLs prevent hotlinking and allow the bucket to be made private later.
    let signedUrl;
    try {
      signedUrl = await createSignedUrl(script.storage_path || script.file_url, 60);
    } catch (signErr) {
      console.error('[downloadScript] Signed URL error:', signErr.message);
      return sendError(res, 'Failed to generate download link.', 500);
    }

    return sendSuccess(
      res,
      { file_url: signedUrl, file_type: script.file_type, title: script.title },
      'Download ready.'
    );
  } catch (err) {
    console.error('[downloadScript] Error:', err.message);
    return sendError(res, 'Failed to process download.', 500);
  }
}

// ─── PUT /api/scripts/:id  [protected, owner only] ───────────────────────────
// Metadata-only update — file replacement is not supported (upload a new script instead).
async function updateScript(req, res) {
  try {
    const { id } = req.params;

    // 1. Verify ownership
    const { error: ownerErr, script: existingScript } = await assertOwnership(req, res, id);
    if (ownerErr) return;

    // 2. Update payload from validate middleware
    const value = req.validated;

    // 3. Sanitize free-text fields
    const updates = {};

    if (value.title       !== undefined) updates.title       = sanitize(value.title);
    if (value.description !== undefined) updates.description = value.description ? sanitize(value.description) : null;
    if (value.composer    !== undefined) updates.composer    = value.composer    ? sanitize(value.composer)    : null;
    if (value.arranger    !== undefined) updates.arranger    = value.arranger    ? sanitize(value.arranger)    : null;
    if (value.language    !== undefined) updates.language    = sanitize(value.language);
    // Enum fields are already validated by Joi — no HTML stripping needed
    if (value.voice_type  !== undefined) updates.voice_type  = value.voice_type;
    if (value.genre       !== undefined) updates.genre       = value.genre;
    if (value.occasion    !== undefined) updates.occasion    = value.occasion;
    if (value.is_published !== undefined) updates.is_published = value.is_published;

    // 4. Persist (updated_at is handled by the on_scripts_updated trigger)
    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('scripts')
      .update(updates)
      .eq('id', existingScript.id)
      .select()
      .single();

    if (updateErr || !updated) {
      console.error('[updateScript] DB error:', updateErr?.message);
      return sendError(res, 'Failed to update script.', 500);
    }

    return sendSuccess(res, safeScript(updated), 'Script updated successfully.');
  } catch (err) {
    console.error('[updateScript] Error:', err.message);
    return sendError(res, 'Failed to update script.', 500);
  }
}

// ─── DELETE /api/scripts/:id  [protected, owner only] ────────────────────────
// Deletes Storage file first, then DB record.
// The DB DELETE cascades to downloads + bookmarks (defined in schema.sql).
async function deleteScript(req, res) {
  try {
    const { id } = req.params;

    // 1. Verify ownership and get the file_url for Storage deletion
    const { error: ownerErr, script } = await assertOwnership(req, res, id);
    if (ownerErr) return;

    // 2. Delete from Supabase Storage (before DB so we keep referential integrity)
    try {
      await deleteFile(script.file_url);
    } catch (storageErr) {
      // Log the error but proceed — a Storage delete failure shouldn't leave a
      // dangling DB record that prevents the user from recovering.
      console.error('[deleteScript] Storage delete error:', storageErr.message);
    }

    // 3. Delete DB record (cascades to downloads + bookmarks automatically)
    const { error: dbErr } = await supabaseAdmin
      .from('scripts')
      .delete()
      .eq('id', id);

    if (dbErr) {
      console.error('[deleteScript] DB delete error:', dbErr.message);
      return sendError(res, 'Failed to delete script record.', 500);
    }

    return sendNoContent(res);
  } catch (err) {
    console.error('[deleteScript] Error:', err.message);
    return sendError(res, 'Failed to delete script.', 500);
  }
}

// ─── Stats cache: 5 minutes in-memory ─────────────────────────────────────────
const STATS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let statsCache = null;
let statsCacheExpiry = 0;

// ─── GET /api/scripts/stats  [public] ────────────────────────────────────────
// Returns aggregate platform counts for the landing page stats section.
// Cached for 5 minutes to reduce DB load.
async function getStats(req, res) {
  try {
    const now = Date.now();
    if (statsCache && now < statsCacheExpiry) {
      return sendSuccess(res, statsCache, 'Stats retrieved.');
    }

    const [scriptsRes, usersRes, downloadsRes] = await Promise.all([
      // Published script count
      supabaseAdmin
        .from('scripts')
        .select('*', { count: 'exact', head: true })
        .eq('is_published', true),

      // Registered user count
      supabaseAdmin
        .from('profiles')
        .select('*', { count: 'exact', head: true }),

      // Total download events
      supabaseAdmin
        .from('downloads')
        .select('*', { count: 'exact', head: true }),
    ]);

    const payload = {
      scripts:   scriptsRes.count   || 0,
      users:     usersRes.count     || 0,
      downloads: downloadsRes.count || 0,
    };
    statsCache = payload;
    statsCacheExpiry = now + STATS_CACHE_TTL_MS;

    return sendSuccess(res, payload, 'Stats retrieved.');
  } catch (err) {
    console.error('[getStats] Error:', err.message);
    return sendError(res, 'Failed to retrieve stats.', 500);
  }
}

module.exports = {
  uploadScript,
  getAllScripts,
  getScriptById,
  downloadScript,
  updateScript,
  deleteScript,
  getUserScripts,
  getStats,
};
