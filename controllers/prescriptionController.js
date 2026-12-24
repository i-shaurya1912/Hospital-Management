const Prescription = require("../models/Prescription");
const Patient = require("../models/Patient");
const Doctor = require("../models/Doctor");
const Appointment = require("../models/Appointment");
const Notification = require("../models/Notification");
const logger = require("../config/logger");
const { createNotification } = require("./notificationController");
const { invalidateDashboard } = require("../services/cacheService");
const { generatePrescriptionPdf } = require("../services/pdfService");
const { recordAudit } = require("../services/auditService");

const MAX_MEDICINES = 20;
const CARE_STATUSES = ["scheduled", "completed"];
const DOCTOR_DELETE_WINDOW_MS = 24 * 60 * 60 * 1000;
const MEDICINE_LIMITS = { name: 100, dosage: 50, frequency: 50, duration: 50 };
const EMPTY_LIST = { prescriptions: [], total: 0, page: 1, pages: 1 };

const isObjectId = (value) => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
const withDr = (name) => (/^dr\.?\s/i.test(name) ? name : `Dr. ${name}`);

const cleanMedicines = (list) => {
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_MEDICINES) {
    return { error: `Add between 1 and ${MAX_MEDICINES} medicines` };
  }

  const medicines = [];
  for (const item of list) {
    const clean = {};
    for (const [field, max] of Object.entries(MEDICINE_LIMITS)) {
      const value = typeof item?.[field] === "string" ? item[field].trim() : "";
      if (value.length === 0 || value.length > max) {
        return { error: `Each medicine needs a ${field} (max ${max} characters)` };
      }
      clean[field] = value;
    }
    medicines.push(clean);
  }
  return { medicines };
};

// GET /api/prescriptions
exports.getPrescriptions = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 50);

    const filter = {};
    if (req.user.role === "patient") {
      const patient = await Patient.findOne({ user: req.user._id }).select("_id");
      if (!patient) return res.json(EMPTY_LIST);
      filter.patient = patient._id;
    } else if (req.user.role === "doctor") {
      const doctor = await Doctor.findOne({ user: req.user._id }).select("_id");
      if (!doctor) return res.json(EMPTY_LIST);
      filter.doctor = doctor._id;
    }

    const [prescriptions, total] = await Promise.all([
      Prescription.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("patient", "name age gender")
        .populate("doctor", "name specialization"),
      Prescription.countDocuments(filter),
    ]);

    res.json({ prescriptions, total, page, pages: Math.max(Math.ceil(total / limit), 1) });
  } catch (err) {
    logger.error(`Get prescriptions error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch prescriptions" });
  }
};

// GET /api/prescriptions/:id/pdf - server-side PDF prescription download
exports.downloadPrescriptionPdf = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: "Invalid prescription id" });

    const prescription = await Prescription.findById(req.params.id)
      .populate("patient", "name age gender")
      .populate("doctor", "name specialization")
      .lean();
    if (!prescription) return res.status(404).json({ message: "Prescription not found" });

    if (req.user.role === "patient") {
      const patient = await Patient.findOne({ user: req.user._id }).select("_id");
      if (!patient || String(prescription.patient?._id) !== patient._id.toString()) {
        return res.status(403).json({ message: "Access denied" });
      }
    } else if (req.user.role === "doctor") {
      const doctor = await Doctor.findOne({ user: req.user._id }).select("_id");
      if (!doctor || String(prescription.doctor?._id) !== doctor._id.toString()) {
        return res.status(403).json({ message: "Access denied" });
      }
    }

    const pdf = await generatePrescriptionPdf(prescription);
    const ref = `RX-${String(prescription._id).slice(-6).toUpperCase()}`;
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${ref}.pdf"`,
      "Cache-Control": "private, no-store",
    });
    res.send(pdf);
  } catch (err) {
    logger.error(`Prescription PDF error: ${err.message}`);
    res.status(500).json({ message: "Failed to generate prescription PDF" });
  }
};

// POST /api/prescriptions - doctors only
exports.createPrescription = async (req, res) => {
  try {
    const doctor = await Doctor.findOne({ user: req.user._id });
    if (!doctor) {
      return res.status(403).json({ message: "No doctor profile is linked to this account" });
    }

    const { patient: patientId, appointment: appointmentId, diagnosis, notes } = req.body;

    if (!isObjectId(patientId)) return res.status(400).json({ message: "A valid patient is required" });
    const patient = await Patient.findById(patientId);
    if (!patient) return res.status(404).json({ message: "Patient not found" });

    let appointment = null;
    if (appointmentId !== undefined && appointmentId !== null && appointmentId !== "") {
      if (!isObjectId(appointmentId)) return res.status(400).json({ message: "Invalid appointment" });
      appointment = await Appointment.findOne({
        _id: appointmentId,
        doctor: doctor._id,
        patient: patient._id,
        status: { $in: CARE_STATUSES },
      });
      if (!appointment) {
        return res.status(400).json({ message: "This appointment does not match the doctor and patient" });
      }
    } else {
      const related = await Appointment.exists({
        doctor: doctor._id,
        patient: patient._id,
        status: { $in: CARE_STATUSES },
      });
      if (!related) {
        logger.warn(`Access denied: ${req.user.email} tried to prescribe for patient ${patient._id}`);
        return res
          .status(403)
          .json({ message: "You can only write prescriptions for patients you have an appointment with" });
      }
    }

    if (diagnosis !== undefined && (typeof diagnosis !== "string" || diagnosis.length > 300)) {
      return res.status(400).json({ message: "Diagnosis can be up to 300 characters" });
    }
    if (notes !== undefined && (typeof notes !== "string" || notes.length > 1000)) {
      return res.status(400).json({ message: "Notes can be up to 1000 characters" });
    }

    const cleaned = cleanMedicines(req.body.medicines);
    if (cleaned.error) return res.status(400).json({ message: cleaned.error });

    const prescription = await Prescription.create({
      patient: patient._id,
      doctor: doctor._id,
      appointment: appointment?._id,
      diagnosis: typeof diagnosis === "string" ? diagnosis.trim() : undefined,
      medicines: cleaned.medicines,
      notes: typeof notes === "string" ? notes.trim() : undefined,
    });

    await invalidateDashboard();
    await recordAudit({
      req,
      action: "PRESCRIPTION_CREATED",
      entityType: "Prescription",
      entityId: prescription._id,
      metadata: { patientId: String(patient._id), medicineCount: cleaned.medicines.length },
    });

    logger.info(`Prescription created: ${prescription._id} (patient ${patient._id}) by ${req.user.email}`);

    if (patient.user) {
      await createNotification({
        userId: patient.user,
        message: `${withDr(doctor.name)} wrote a new prescription for you`,
        type: "prescription",
        relatedId: prescription._id,
      });
    }

    res.status(201).json(prescription);
  } catch (err) {
    logger.error(`Create prescription error: ${err.message}`);
    res.status(400).json({ message: "Failed to save the prescription" });
  }
};

// DELETE /api/prescriptions/:id
exports.deletePrescription = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: "Invalid prescription id" });

    const prescription = await Prescription.findById(req.params.id);
    if (!prescription) return res.status(404).json({ message: "Prescription not found" });

    if (req.user.role === "doctor") {
      const doctor = await Doctor.findOne({ user: req.user._id }).select("_id");
      if (!doctor || prescription.doctor.toString() !== doctor._id.toString()) {
        logger.warn(`Access denied: ${req.user.email} tried to delete prescription ${prescription._id}`);
        return res.status(403).json({ message: "You can only delete prescriptions you wrote" });
      }
      if (Date.now() - prescription.createdAt.getTime() > DOCTOR_DELETE_WINDOW_MS) {
        return res.status(403).json({
          message: "Prescriptions can be deleted by the doctor only within 24 hours. Please ask an admin.",
        });
      }
    }

    await prescription.deleteOne();
    await invalidateDashboard();
    await recordAudit({
      req,
      action: "PRESCRIPTION_DELETED",
      entityType: "Prescription",
      entityId: prescription._id,
    });

    try {
      await Notification.deleteMany({ type: "prescription", relatedId: prescription._id });
    } catch (cleanupErr) {
      logger.error(`Could not clean up notifications of prescription ${prescription._id}: ${cleanupErr.message}`);
    }

    logger.warn(`Prescription DELETED: ${prescription._id} by ${req.user.email}`);
    res.json({ message: "Prescription deleted" });
  } catch (err) {
    logger.error(`Delete prescription error: ${err.message}`);
    res.status(500).json({ message: "Failed to delete the prescription" });
  }
};
