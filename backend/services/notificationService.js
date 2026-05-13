'use strict';

/**
 * notificationService.js
 * Central helper for creating in-app notifications.
 * Always uses supabaseAdmin so inserts bypass RLS.
 *
 * Callers (controllers) should fire-and-forget: never await unless you want
 * notification errors to block the primary response.
 *
 * Usage:
 *   notificationService.notify({ userId, actorId, type, entityId, data });
 */

const { supabaseAdmin } = require('../config/supabase');

const VALID_TYPES = new Set(['comment', 'rating', 'review', 'bookmark', 'download', 'system']);

/**
 * Insert a notification row.
 * Silently skips self-notifications (userId === actorId).
 *
 * @param {object} opts
 * @param {string}  opts.userId      - recipient (script owner)
 * @param {string}  [opts.actorId]   - who triggered the event
 * @param {string}  opts.type        - 'comment' | 'rating' | 'review' | 'bookmark' | 'download' | 'system'
 * @param {string}  [opts.entityType='script']
 * @param {string}  [opts.entityId]  - script UUID
 * @param {object}  [opts.data={}]   - extra JSON context (script_title, actor_username, etc.)
 */
async function notify({ userId, actorId, type, entityType = 'script', entityId, data = {} }) {
  try {
    if (!userId || !VALID_TYPES.has(type)) return;
    if (actorId && actorId === userId) return; // never notify yourself

    const { error } = await supabaseAdmin.from('notifications').insert({
      user_id:     userId,
      actor_id:    actorId ?? null,
      type,
      entity_type: entityType,
      entity_id:   entityId ?? null,
      data,
    });

    if (error) {
      console.error('[notificationService] Insert error:', error.message);
    }
  } catch (err) {
    console.error('[notificationService] Unexpected error:', err.message);
  }
}

module.exports = { notify };
