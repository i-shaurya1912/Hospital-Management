const express = require("express");
const router = express.Router();
const { getAuditLogs } = require("../controllers/auditLogController");
const { protect, authorize } = require("../middleware/auth");

router.use(protect);
router.get("/", authorize("admin"), getAuditLogs);

module.exports = router;
