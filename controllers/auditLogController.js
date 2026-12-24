const AuditLog = require("../models/AuditLog");
const logger = require("../config/logger");

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// GET /api/audit-logs?action=&status=&search=&page=&limit=
exports.getAuditLogs = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);

    const filter = {};
    if (typeof req.query.action === "string" && req.query.action.trim()) {
      filter.action = req.query.action.trim().toUpperCase();
    }
    if (["success", "failure", "denied"].includes(req.query.status)) {
      filter.status = req.query.status;
    }
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 60) : "";
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ actorEmail: regex }, { action: regex }, { entityType: regex }];
    }

    const [logs, total, actions] = await Promise.all([
      AuditLog.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(filter),
      AuditLog.distinct("action"),
    ]);

    res.json({
      logs,
      total,
      page,
      pages: Math.max(Math.ceil(total / limit), 1),
      availableActions: actions.sort(),
    });
  } catch (err) {
    logger.error(`Get audit logs error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch audit logs" });
  }
};
