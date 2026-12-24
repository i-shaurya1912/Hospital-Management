const Department = require("../models/Department");
const Doctor = require("../models/Doctor");
const logger = require("../config/logger");
const { getOrSet, invalidateDepartments, invalidateDashboard } = require("../services/cacheService");
const { recordAudit } = require("../services/auditService");

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// GET /api/departments?search=&status=
exports.getDepartments = async (req, res) => {
  try {
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 60) : "";
    const status = ["active", "inactive"].includes(req.query.status) ? req.query.status : "";
    const cacheKey = `vh:departments:${status || "all"}:${search.toLowerCase()}`;

    const { data, cacheStatus } = await getOrSet(cacheKey, 120, async () => {
      const filter = {};
      if (status) filter.status = status;
      if (search) {
        const regex = new RegExp(escapeRegex(search), "i");
        filter.$or = [{ name: regex }, { code: regex }];
      }

      const departments = await Department.find(filter)
        .sort({ name: 1 })
        .populate("headDoctor", "name specialization")
        .lean();

      const counts = await Doctor.aggregate([
        { $match: { department: { $ne: null } } },
        { $group: { _id: "$department", count: { $sum: 1 } } },
      ]);
      const countMap = new Map(counts.map((c) => [String(c._id), c.count]));

      return departments.map((d) => ({
        ...d,
        doctorCount: countMap.get(String(d._id)) || 0,
      }));
    });

    res.set("X-Cache", cacheStatus);
    res.json({ departments: data, total: data.length });
  } catch (err) {
    logger.error(`Get departments error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch departments" });
  }
};

// POST /api/departments - admin
exports.createDepartment = async (req, res) => {
  try {
    const payload = { ...req.body };
    if (!payload.headDoctor) payload.headDoctor = null;
    if (payload.description === "") delete payload.description;
    if (payload.floor === "") delete payload.floor;
    if (payload.phone === "") delete payload.phone;

    const dept = await Department.create(payload);
    await Promise.all([invalidateDepartments(), invalidateDashboard()]);
    await recordAudit({
      req,
      action: "DEPARTMENT_CREATED",
      entityType: "Department",
      entityId: dept._id,
      metadata: { name: dept.name, code: dept.code },
    });
    res.status(201).json(dept);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "A department with this name or code already exists" });
    }
    logger.error(`Create department error: ${err.message}`);
    res.status(400).json({ message: "Failed to create department" });
  }
};

// PUT /api/departments/:id - admin
exports.updateDepartment = async (req, res) => {
  try {
    const payload = { ...req.body };
    if (payload.headDoctor === "") payload.headDoctor = null;

    const dept = await Department.findByIdAndUpdate(
      req.params.id,
      { $set: payload },
      { new: true, runValidators: true }
    ).populate("headDoctor", "name specialization");

    if (!dept) return res.status(404).json({ message: "Department not found" });

    await Promise.all([invalidateDepartments(), invalidateDashboard()]);
    await recordAudit({
      req,
      action: "DEPARTMENT_UPDATED",
      entityType: "Department",
      entityId: dept._id,
      metadata: { fields: Object.keys(payload) },
    });
    res.json(dept);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "A department with this name or code already exists" });
    }
    logger.error(`Update department error: ${err.message}`);
    res.status(400).json({ message: "Failed to update department" });
  }
};

// DELETE /api/departments/:id - admin
exports.deleteDepartment = async (req, res) => {
  try {
    const dept = await Department.findById(req.params.id);
    if (!dept) return res.status(404).json({ message: "Department not found" });

    const assignedDoctors = await Doctor.countDocuments({ department: dept._id });
    if (assignedDoctors > 0) {
      return res.status(409).json({
        message: `Cannot delete department with ${assignedDoctors} assigned doctor(s). Reassign them first.`,
      });
    }

    await dept.deleteOne();
    await Promise.all([invalidateDepartments(), invalidateDashboard()]);
    await recordAudit({
      req,
      action: "DEPARTMENT_DELETED",
      entityType: "Department",
      entityId: dept._id,
      metadata: { name: dept.name },
    });
    res.json({ message: "Department deleted" });
  } catch (err) {
    logger.error(`Delete department error: ${err.message}`);
    res.status(500).json({ message: "Failed to delete department" });
  }
};
