const Staff = require("../models/Staff");
const logger = require("../config/logger");
const { recordAudit } = require("../services/auditService");
const { invalidateDashboard } = require("../services/cacheService");

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const ALLOWED_ROLES = [
  "nurse",
  "receptionist",
  "pharmacist",
  "lab_tech",
  "technician",
  "accountant",
  "support",
];
const ALLOWED_STATUSES = ["active", "on_leave", "inactive"];

// GET /api/staff?search=&role=&status=&page=&limit=
exports.getStaff = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 50);

    const filter = {};
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 60) : "";
    if (search) {
      const regex = new RegExp(escapeRegex(search), "i");
      filter.$or = [{ name: regex }, { employeeId: regex }, { email: regex }, { phone: regex }];
    }
    if (ALLOWED_ROLES.includes(req.query.role)) filter.role = req.query.role;
    if (ALLOWED_STATUSES.includes(req.query.status)) filter.status = req.query.status;

    const [staff, total] = await Promise.all([
      Staff.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("department", "name code"),
      Staff.countDocuments(filter),
    ]);

    res.json({ staff, total, page, pages: Math.max(Math.ceil(total / limit), 1) });
  } catch (err) {
    logger.error(`Get staff error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch staff" });
  }
};

// POST /api/staff
exports.createStaff = async (req, res) => {
  try {
    const payload = { ...req.body };
    if (!payload.department) payload.department = null;
    if (payload.notes === "") delete payload.notes;

    const member = await Staff.create(payload);
    await invalidateDashboard();
    await recordAudit({
      req,
      action: "STAFF_CREATED",
      entityType: "Staff",
      entityId: member._id,
      metadata: { employeeId: member.employeeId, role: member.role },
    });
    res.status(201).json(await member.populate("department", "name code"));
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "A staff member with this employee ID or email already exists" });
    }
    logger.error(`Create staff error: ${err.message}`);
    res.status(400).json({ message: "Failed to create staff member" });
  }
};

// PUT /api/staff/:id
exports.updateStaff = async (req, res) => {
  try {
    const payload = { ...req.body };
    if (payload.department === "") payload.department = null;

    const member = await Staff.findByIdAndUpdate(
      req.params.id,
      { $set: payload },
      { new: true, runValidators: true }
    ).populate("department", "name code");

    if (!member) return res.status(404).json({ message: "Staff member not found" });

    await invalidateDashboard();
    await recordAudit({
      req,
      action: "STAFF_UPDATED",
      entityType: "Staff",
      entityId: member._id,
      metadata: { fields: Object.keys(payload) },
    });
    res.json(member);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "Employee ID or email already in use" });
    }
    logger.error(`Update staff error: ${err.message}`);
    res.status(400).json({ message: "Failed to update staff member" });
  }
};

// DELETE /api/staff/:id
exports.deleteStaff = async (req, res) => {
  try {
    const member = await Staff.findByIdAndDelete(req.params.id);
    if (!member) return res.status(404).json({ message: "Staff member not found" });

    await invalidateDashboard();
    await recordAudit({
      req,
      action: "STAFF_DELETED",
      entityType: "Staff",
      entityId: member._id,
      metadata: { employeeId: member.employeeId, name: member.name },
    });
    res.json({ message: "Staff member deleted" });
  } catch (err) {
    logger.error(`Delete staff error: ${err.message}`);
    res.status(500).json({ message: "Failed to delete staff member" });
  }
};
