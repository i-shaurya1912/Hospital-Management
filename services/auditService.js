const AuditLog = require("../models/AuditLog");
const logger = require("../config/logger");

// Never fails the calling HTTP request — audit logging is best-effort and structured
const recordAudit = async ({
  req,
  actor,
  action,
  entityType,
  entityId,
  status = "success",
  metadata = {},
}) => {
  try {
    const user = actor || req?.user || null;
    await AuditLog.create({
      actor: user?._id || user?.id || null,
      actorEmail: user?.email || metadata.email || null,
      actorRole: user?.role || null,
      action,
      entityType,
      entityId: entityId ? String(entityId) : undefined,
      status,
      ip: req?.ip || req?.socket?.remoteAddress || null,
      userAgent: req?.get ? String(req.get("user-agent") || "").slice(0, 300) : null,
      metadata,
    });
  } catch (err) {
    logger.error(`AuditLog write failed (${action}): ${err.message}`);
  }
};

module.exports = { recordAudit };
