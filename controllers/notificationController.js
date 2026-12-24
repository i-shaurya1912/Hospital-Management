const Notification = require("../models/Notification");
const logger = require("../config/logger");
const { emitToUser } = require("../services/socketService");

const isObjectId = (value) => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);

// GET /api/notifications?unread=true&page=&limit= - only the logged-in user's own
exports.getMyNotifications = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 15, 1), 50);

    const own = { user: req.user._id };
    const filter = req.query.unread === "true" ? { ...own, read: false } : own;

    const [notifications, total, unreadCount] = await Promise.all([
      Notification.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Notification.countDocuments(filter),
      Notification.countDocuments({ ...own, read: false }),
    ]);

    res.json({
      notifications,
      total,
      unreadCount,
      page,
      pages: Math.max(Math.ceil(total / limit), 1),
    });
  } catch (err) {
    logger.error(`Get notifications error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch notifications" });
  }
};

// GET /api/notifications/unread-count
exports.getUnreadCount = async (req, res) => {
  try {
    const count = await Notification.countDocuments({ user: req.user._id, read: false });
    res.json({ count });
  } catch (err) {
    logger.error(`Unread count error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch unread count" });
  }
};

// PUT /api/notifications/:id/read
exports.markAsRead = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid notification id" });
    }
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, user: req.user._id },
      { read: true },
      { new: true }
    );
    if (!notification) return res.status(404).json({ message: "Notification not found" });
    res.json(notification);
  } catch (err) {
    logger.error(`Mark read error: ${err.message}`);
    res.status(500).json({ message: "Failed to update notification" });
  }
};

// PUT /api/notifications/read-all
exports.markAllAsRead = async (req, res) => {
  try {
    const result = await Notification.updateMany({ user: req.user._id, read: false }, { read: true });
    res.json({ message: "All notifications marked as read", updated: result.modifiedCount });
  } catch (err) {
    logger.error(`Mark all read error: ${err.message}`);
    res.status(500).json({ message: "Failed to update notifications" });
  }
};

// DELETE /api/notifications/:id
exports.deleteNotification = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid notification id" });
    }
    const deleted = await Notification.findOneAndDelete({ _id: req.params.id, user: req.user._id });
    if (!deleted) return res.status(404).json({ message: "Notification not found" });
    res.json({ message: "Notification deleted" });
  } catch (err) {
    logger.error(`Delete notification error: ${err.message}`);
    res.status(500).json({ message: "Failed to delete notification" });
  }
};

// Internal helper: persists notification and pushes in real time over Socket.IO
exports.createNotification = async ({ userId, message, type, relatedId }) => {
  try {
    const notification = await Notification.create({ user: userId, message, type, relatedId });
    emitToUser(userId, "notification:new", {
      _id: notification._id,
      message: notification.message,
      type: notification.type,
      relatedId: notification.relatedId,
      read: false,
      createdAt: notification.createdAt,
    });
    return notification;
  } catch (err) {
    logger.error(`Failed to create notification: ${err.message}`);
    return null;
  }
};
