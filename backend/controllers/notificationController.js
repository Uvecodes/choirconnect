'use strict';

/**
 * notificationController.js
 * In-app notification management.
 *
 * Routes:
 *   GET  /api/notifications          — list recent (auth)
 *   GET  /api/notifications/unread   — unread count badge (auth)
 *   PUT  /api/notifications/read-all — mark all read (auth)
 *   PUT  /api/notifications/:id/read — mark one read (auth)
 *   DELETE /api/notifications/:id    — delete a notification (auth)
 */

const { supabaseAdmin } = require('../config/supabase');
const { sendSuccess, sendError, sendNoContent } = require('../utils/apiResponse');

const PAGE_LIMIT = 20;

// =============================================================================
// GET /api/notifications
// =============================================================================
async function listNotifications(req, res) {
  try {
    const userId = req.user.id;
    const page   = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit  = Math.min(Math.max(parseInt(req.query.limit, 10) || PAGE_LIMIT, 1), 50);
    const offset = (page - 1) * limit;

    const { data: notifications, error, count } = await supabaseAdmin
      .from('notifications')
      .select(
        `id, type, entity_type, entity_id, data, read, created_at,
         actor:actor_id ( username, avatar_url )`,
        { count: 'exact' }
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      console.error('[listNotifications] DB error:', error.message);
      return sendError(res, 'Failed to load notifications.', 500);
    }

    const total    = count ?? 0;
    const unread   = (notifications ?? []).filter((n) => !n.read).length;

    return sendSuccess(res, {
      notifications: notifications ?? [],
      total,
      unread,
      page,
      limit,
      pages: Math.ceil(total / limit) || 1,
    }, 'Notifications retrieved.');
  } catch (err) {
    console.error('[listNotifications] Error:', err.message);
    return sendError(res, 'Failed to load notifications.', 500);
  }
}

// =============================================================================
// GET /api/notifications/unread — lightweight badge count endpoint
// =============================================================================
async function getUnreadCount(req, res) {
  try {
    const { count, error } = await supabaseAdmin
      .from('notifications')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', req.user.id)
      .eq('read', false);

    if (error) return sendError(res, 'Failed to get unread count.', 500);
    return sendSuccess(res, { count: count ?? 0 }, 'Unread count retrieved.');
  } catch (err) {
    console.error('[getUnreadCount] Error:', err.message);
    return sendError(res, 'Failed to get unread count.', 500);
  }
}

// =============================================================================
// PUT /api/notifications/read-all
// =============================================================================
async function markAllRead(req, res) {
  try {
    const { error } = await supabaseAdmin
      .from('notifications')
      .update({ read: true })
      .eq('user_id', req.user.id)
      .eq('read', false);

    if (error) {
      console.error('[markAllRead] DB error:', error.message);
      return sendError(res, 'Failed to mark notifications as read.', 500);
    }

    return sendSuccess(res, null, 'All notifications marked as read.');
  } catch (err) {
    console.error('[markAllRead] Error:', err.message);
    return sendError(res, 'Failed to mark notifications as read.', 500);
  }
}

// =============================================================================
// PUT /api/notifications/:id/read
// =============================================================================
async function markOneRead(req, res) {
  try {
    const { id }   = req.params;
    const userId   = req.user.id;

    const { error } = await supabaseAdmin
      .from('notifications')
      .update({ read: true })
      .eq('id', id)
      .eq('user_id', userId);

    if (error) {
      console.error('[markOneRead] DB error:', error.message);
      return sendError(res, 'Failed to mark notification as read.', 500);
    }

    return sendSuccess(res, null, 'Notification marked as read.');
  } catch (err) {
    console.error('[markOneRead] Error:', err.message);
    return sendError(res, 'Failed to mark notification as read.', 500);
  }
}

// =============================================================================
// DELETE /api/notifications/:id
// =============================================================================
async function deleteNotification(req, res) {
  try {
    const { id } = req.params;

    const { error } = await supabaseAdmin
      .from('notifications')
      .delete()
      .eq('id', id)
      .eq('user_id', req.user.id);

    if (error) {
      console.error('[deleteNotification] DB error:', error.message);
      return sendError(res, 'Failed to delete notification.', 500);
    }

    return sendNoContent(res);
  } catch (err) {
    console.error('[deleteNotification] Error:', err.message);
    return sendError(res, 'Failed to delete notification.', 500);
  }
}

module.exports = { listNotifications, getUnreadCount, markAllRead, markOneRead, deleteNotification };
