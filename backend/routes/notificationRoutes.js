'use strict';

const express        = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const {
  listNotifications,
  getUnreadCount,
  markAllRead,
  markOneRead,
  deleteNotification,
} = require('../controllers/notificationController');

const router = express.Router();

// All notification routes require authentication
router.use(authMiddleware);

// GET  /api/notifications          — list recent (paginated)
// GET  /api/notifications/unread   — unread count badge (lightweight)
// PUT  /api/notifications/read-all — mark all as read
router.get('/',         listNotifications);
router.get('/unread',   getUnreadCount);
router.put('/read-all', markAllRead);

// Individual notification operations
// IMPORTANT: static paths above MUST be declared before /:id
router.put('/:id/read', markOneRead);
router.delete('/:id',   deleteNotification);

module.exports = router;
