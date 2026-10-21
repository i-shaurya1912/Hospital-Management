const mongoose = require("mongoose");
const logger = require("../config/logger");

const RETENTION_DAYS = 90;

const notificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    message: { type: String, required: true, maxlength: 500 },
    type: {
      type: String,
      enum: ["appointment", "billing", "prescription", "general"],
      default: "general",
    },
    read: { type: Boolean, default: false },
    relatedId: { type: mongoose.Schema.Types.ObjectId },
  },
  { timestamps: true }
);

// One user's notifications, newest first (list page and unread count)
notificationSchema.index({ user: 1, createdAt: -1, _id: -1 });

// MongoDB deletes notifications automatically after 90 days
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: RETENTION_DAYS * 24 * 60 * 60 });

const Notification = mongoose.model("Notification", notificationSchema);

Notification.on("index", (err) => {
  if (err) logger.error(`Notification index error: ${err.message}`);
});

module.exports = Notification;