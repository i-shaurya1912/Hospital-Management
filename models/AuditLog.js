const mongoose = require("mongoose");

const AUDIT_RETENTION_DAYS = 365;

const auditLogSchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    actorEmail: { type: String, trim: true, maxlength: 120 },
    actorRole: { type: String, trim: true, maxlength: 30 },
    action: { type: String, required: true, trim: true, maxlength: 80 },
    entityType: { type: String, trim: true, maxlength: 50 },
    entityId: { type: String, trim: true, maxlength: 80 },
    status: { type: String, enum: ["success", "failure", "denied"], default: "success" },
    ip: { type: String, maxlength: 100 },
    userAgent: { type: String, maxlength: 300 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });
auditLogSchema.index({ status: 1, createdAt: -1 });
auditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: AUDIT_RETENTION_DAYS * 24 * 60 * 60 });

module.exports = mongoose.model("AuditLog", auditLogSchema);
