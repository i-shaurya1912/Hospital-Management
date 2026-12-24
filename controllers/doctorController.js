const Doctor = require("../models/Doctor");
const Appointment = require("../models/Appointment");
const User = require("../models/User");
const logger = require("../config/logger");
const { passwordProblem } = require("../utils/password");
const { parseDate, getSlotsForDate } = require("../utils/schedule");
const {
  getOrSet,
  invalidateDoctors,
  invalidateDashboard,
  invalidateDepartments,
} = require("../services/cacheService");
const { recordAudit } = require("../services/auditService");

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SLOT_REGEX = /^(0[1-9]|1[0-2]):[0-5]\d (AM|PM)$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OBJECT_ID_REGEX = /^[a-f\d]{24}$/i;

const DOCTOR_SELF_EDITABLE = [
  "phone",
  "experienceYears",
  "availableDays",
  "timeSlots",
  "qualifications",
  "bio",
];

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isText = (value, max) =>
  typeof value === "string" && value.trim().length > 0 && value.trim().length <= max;

const slotToMinutes = (slot) => {
  const [time, meridiem] = slot.split(" ");
  const [hours, minutes] = time.split(":").map(Number);
  return ((hours % 12) + (meridiem === "PM" ? 12 : 0)) * 60 + minutes;
};

const shapeQuery = (query, role) => {
  query.populate("department", "name code");
  if (role === "admin") return query.populate("user", "email");
  if (role === "patient") return query.select("-user -phone");
  return query.select("-user");
};

const cleanDoctorInput = (body, { requireAll }) => {
  const data = {};

  if (body.name !== undefined || requireAll) {
    if (!isText(body.name, 100)) return { error: "Name is required (max 100 characters)" };
    data.name = body.name.trim();
  }
  if (body.specialization !== undefined || requireAll) {
    if (!isText(body.specialization, 100)) {
      return { error: "Specialization is required (max 100 characters)" };
    }
    data.specialization = body.specialization.trim();
  }
  if (body.department !== undefined) {
    if (body.department === "" || body.department === null) {
      data.department = null;
    } else if (typeof body.department === "string" && OBJECT_ID_REGEX.test(body.department)) {
      data.department = body.department;
    } else {
      return { error: "Invalid department id" };
    }
  }
  if (body.qualifications !== undefined) {
    if (typeof body.qualifications !== "string" || body.qualifications.length > 200) {
      return { error: "Qualifications can be up to 200 characters" };
    }
    data.qualifications = body.qualifications.trim();
  }
  if (body.bio !== undefined) {
    if (typeof body.bio !== "string" || body.bio.length > 600) {
      return { error: "Bio can be up to 600 characters" };
    }
    data.bio = body.bio.trim();
  }
  if (body.phone !== undefined || requireAll) {
    if (!isText(body.phone, 20)) return { error: "Phone is required (max 20 characters)" };
    data.phone = body.phone.trim();
  }
  if (body.consultationFee !== undefined || requireAll) {
    const fee = body.consultationFee;
    if (typeof fee !== "number" || !Number.isFinite(fee) || fee < 0 || fee > 100000) {
      return { error: "Consultation fee must be between 0 and 100000" };
    }
    data.consultationFee = fee;
  }
  if (body.experienceYears !== undefined) {
    const years = body.experienceYears;
    if (!Number.isInteger(years) || years < 0 || years > 70) {
      return { error: "Experience must be a whole number between 0 and 70" };
    }
    data.experienceYears = years;
  }
  if (body.availableDays !== undefined) {
    const days = body.availableDays;
    if (!Array.isArray(days) || !days.every((day) => DAYS.includes(day))) {
      return { error: "Invalid available days" };
    }
    data.availableDays = DAYS.filter((day) => days.includes(day));
  }
  if (body.timeSlots !== undefined) {
    const slots = body.timeSlots;
    const valid =
      Array.isArray(slots) &&
      slots.length >= 1 &&
      slots.length <= 20 &&
      slots.every((slot) => typeof slot === "string" && SLOT_REGEX.test(slot));
    if (!valid) return { error: "Time slots must look like 09:00 AM (1 to 20 slots)" };
    data.timeSlots = [...new Set(slots)].sort((a, b) => slotToMinutes(a) - slotToMinutes(b));
  }

  return { data };
};

// GET /api/doctors/me - doctor self profile
exports.getMyDoctorProfile = async (req, res) => {
  try {
    const doctor = await Doctor.findOne({ user: req.user._id }).populate("department", "name code");
    if (!doctor) return res.status(404).json({ message: "Doctor profile not found" });
    res.json({ doctor });
  } catch (err) {
    logger.error(`Get own doctor profile error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch doctor profile" });
  }
};

// GET /api/doctors?search=&department=&page=&limit= - Redis cache-aside
exports.getDoctors = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 9, 1), 50);
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 50) : "";
    const department =
      typeof req.query.department === "string" && OBJECT_ID_REGEX.test(req.query.department)
        ? req.query.department
        : "";

    const cacheKey = `vh:doctors:${req.user.role}:p${page}:l${limit}:d${department || "all"}:s${search.toLowerCase()}`;

    const { data, cacheStatus } = await getOrSet(cacheKey, 120, async () => {
      const filter = {};
      if (department) filter.department = department;
      if (search) {
        const regex = new RegExp(escapeRegex(search), "i");
        filter.$or = [{ name: regex }, { specialization: regex }];
      }

      const query = Doctor.find(filter)
        .sort({ name: 1 })
        .skip((page - 1) * limit)
        .limit(limit);

      const [doctors, total] = await Promise.all([
        shapeQuery(query, req.user.role).lean(),
        Doctor.countDocuments(filter),
      ]);

      return { doctors, total, page, pages: Math.max(Math.ceil(total / limit), 1) };
    });

    res.set("X-Cache", cacheStatus);
    res.json(data);
  } catch (err) {
    logger.error(`Get doctors error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch doctors" });
  }
};

// GET /api/doctors/:id
exports.getDoctor = async (req, res) => {
  try {
    const doctor = await shapeQuery(Doctor.findById(req.params.id), req.user.role);
    if (!doctor) return res.status(404).json({ message: "Doctor not found" });
    res.json(doctor);
  } catch (err) {
    logger.error(`Get doctor error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch doctor" });
  }
};

// GET /api/doctors/:id/slots?date=YYYY-MM-DD - Redis cache-aside (short TTL 30s)
exports.getAvailableSlots = async (req, res) => {
  try {
    const doctor = await Doctor.findById(req.params.id);
    if (!doctor) return res.status(404).json({ message: "Doctor not found" });

    const date = parseDate(req.query.date);
    if (!date) {
      return res.status(400).json({ message: "date must be a valid date in YYYY-MM-DD format" });
    }

    const cacheKey = `vh:slots:${doctor._id}:${req.query.date}`;
    const { data, cacheStatus } = await getOrSet(cacheKey, 30, () => getSlotsForDate(doctor, date));
    res.set("X-Cache", cacheStatus);
    res.json(data);
  } catch (err) {
    logger.error(`Get slots error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch available slots" });
  }
};

// POST /api/doctors - admin only
exports.createDoctor = async (req, res) => {
  let user = null;
  let doctor = null;

  try {
    const { data, error } = cleanDoctorInput(req.body, { requireAll: true });
    if (error) return res.status(400).json({ message: error });

    const { email, password } = req.body;
    if (typeof email !== "string" || email.trim().length > 100 || !EMAIL_REGEX.test(email.trim())) {
      return res.status(400).json({ message: "A valid email is required" });
    }
    const cleanEmail = email.trim().toLowerCase();

    const problem = passwordProblem(password, { email: cleanEmail });
    if (problem) return res.status(400).json({ message: problem });

    if (await User.findOne({ email: cleanEmail })) {
      return res.status(400).json({ message: "Email already registered" });
    }

    user = await User.create({
      name: data.name,
      email: cleanEmail,
      password,
      role: "doctor",
      mustChangePassword: true,
    });
    doctor = await Doctor.create({ ...data, user: user._id });
    user.doctorProfile = doctor._id;
    await user.save();

    await Promise.all([invalidateDoctors(), invalidateDepartments(), invalidateDashboard()]);
    await recordAudit({
      req,
      action: "DOCTOR_CREATED",
      entityType: "Doctor",
      entityId: doctor._id,
      metadata: { email: cleanEmail, specialization: doctor.specialization },
    });

    logger.info(`Doctor created: ${doctor._id} (${cleanEmail}) by ${req.user.email}`);
    res.status(201).json(await doctor.populate("department", "name code"));
  } catch (err) {
    if (doctor) await doctor.deleteOne().catch(() => {});
    if (user) await user.deleteOne().catch(() => {});

    if (err.code === 11000) {
      return res.status(400).json({ message: "Email already registered" });
    }
    logger.error(`Create doctor error: ${err.message}`);
    res.status(400).json({ message: "Failed to create doctor" });
  }
};

// PUT /api/doctors/:id - admin all, doctor own availability/profile fields
exports.updateDoctor = async (req, res) => {
  try {
    const doctor = await Doctor.findById(req.params.id);
    if (!doctor) return res.status(404).json({ message: "Doctor not found" });

    if (req.user.role === "doctor") {
      const isOwnProfile = doctor.user && doctor.user.toString() === req.user._id.toString();
      if (!isOwnProfile) {
        logger.warn(`Access denied: ${req.user.email} tried to edit doctor ${doctor._id}`);
        return res.status(403).json({ message: "Access denied" });
      }
      const blocked = Object.keys(req.body).filter((key) => !DOCTOR_SELF_EDITABLE.includes(key));
      if (blocked.length > 0) {
        return res.status(403).json({
          message:
            "Doctors can only update phone, experience, bio, qualifications, available days and time slots",
        });
      }
    }

    const { data, error } = cleanDoctorInput(req.body, { requireAll: false });
    if (error) return res.status(400).json({ message: error });
    if (Object.keys(data).length === 0) {
      return res.status(400).json({ message: "Nothing to update" });
    }

    const updated = await Doctor.findByIdAndUpdate(
      req.params.id,
      { $set: data },
      { new: true, runValidators: true }
    ).populate("department", "name code");

    if (data.name && updated.user) {
      await User.findByIdAndUpdate(updated.user, { name: data.name });
    }

    await Promise.all([invalidateDoctors(), invalidateDepartments(), invalidateDashboard()]);
    await recordAudit({
      req,
      action: "DOCTOR_UPDATED",
      entityType: "Doctor",
      entityId: updated._id,
      metadata: { fields: Object.keys(data) },
    });

    logger.info(`Doctor updated: ${updated._id} by ${req.user.email}`);
    res.json(updated);
  } catch (err) {
    logger.error(`Update doctor error: ${err.message}`);
    res.status(400).json({ message: "Failed to update doctor" });
  }
};

// DELETE /api/doctors/:id - admin only
exports.deleteDoctor = async (req, res) => {
  try {
    const doctor = await Doctor.findById(req.params.id);
    if (!doctor) return res.status(404).json({ message: "Doctor not found" });

    const scheduled = await Appointment.countDocuments({ doctor: doctor._id, status: "scheduled" });
    if (scheduled > 0) {
      return res.status(409).json({
        message: `This doctor has ${scheduled} scheduled appointment${scheduled === 1 ? "" : "s"}. Cancel or complete them first.`,
      });
    }

    if (doctor.user) await User.findByIdAndDelete(doctor.user);
    await doctor.deleteOne();

    await Promise.all([invalidateDoctors(), invalidateDepartments(), invalidateDashboard()]);
    await recordAudit({
      req,
      action: "DOCTOR_DELETED",
      entityType: "Doctor",
      entityId: doctor._id,
      metadata: { name: doctor.name },
    });

    logger.warn(`Doctor DELETED: ${doctor._id} (${doctor.name}) by ${req.user.email}`);
    res.json({ message: "Doctor deleted" });
  } catch (err) {
    logger.error(`Delete doctor error: ${err.message}`);
    res.status(500).json({ message: "Failed to delete doctor" });
  }
};
