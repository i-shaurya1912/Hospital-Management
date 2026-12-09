const fs = require("fs");
const path = require("path");
const MedicalRecord = require("../models/MedicalRecord");
const Patient = require("../models/Patient");
const Doctor = require("../models/Doctor");
const Appointment = require("../models/Appointment");
const logger = require("../config/logger");
const { filePathFor } = require("../config/storage");
const { detectFileType } = require("../utils/fileType");

// A doctor has a "care relationship" with a patient once an appointment is booked (not cancelled)
const CARE_STATUSES = ["scheduled", "completed"];

const isObjectId = (value) => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);

// Keep only the file name (no folders) and drop control characters
const cleanFileName = (name) =>
  path.basename(String(name)).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 255) || "file";

// Content-Disposition value that is safe even if the file name has quotes, newlines or non-English letters
const dispositionFor = (name) => {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `inline; filename="${ascii}"; filename*=UTF-8''${encoded}`;
};

// Whose records may this user see?
const accessScope = async (user) => {
  if (user.role === "admin") return { all: true };

  if (user.role === "patient") {
    const patient = await Patient.findOne({ user: user._id }).select("_id");
    return { patientIds: patient ? [patient._id] : [] };
  }

  const doctor = await Doctor.findOne({ user: user._id }).select("_id");
  if (!doctor) return { patientIds: [] };
  const patientIds = await Appointment.distinct("patient", {
    doctor: doctor._id,
    status: { $in: CARE_STATUSES },
  });
  return { patientIds };
};

const canAccess = (scope, patientId) =>
  Boolean(scope.all) || scope.patientIds.some((id) => id.toString() === patientId.toString());

// GET /api/medical-records?patient=&page=&limit=
exports.getRecords = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 50);

    const scope = await accessScope(req.user);
    const filter = {};
    const requested = req.query.patient;

    if (requested !== undefined) {
      if (!isObjectId(requested)) return res.status(400).json({ message: "Invalid patient id" });
      if (!canAccess(scope, requested)) {
        logger.warn(`Access denied: ${req.user.email} asked for records of patient ${requested}`);
        return res.status(403).json({ message: "Access denied" });
      }
      filter.patient = requested;
    } else if (!scope.all) {
      filter.patient = { $in: scope.patientIds };
    }

    const [records, total] = await Promise.all([
      MedicalRecord.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate("patient", "name")
        .populate("uploadedBy", "name role"),
      MedicalRecord.countDocuments(filter),
    ]);

    res.json({ records, total, page, pages: Math.max(Math.ceil(total / limit), 1) });
  } catch (err) {
    logger.error(`Get records error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch records" });
  }
};

// GET /api/medical-records/:id/file - the only way to read a file
exports.downloadRecord = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: "Invalid record id" });

    const record = await MedicalRecord.findById(req.params.id);
    if (!record) return res.status(404).json({ message: "Record not found" });

    const scope = await accessScope(req.user);
    if (!canAccess(scope, record.patient)) {
      logger.warn(`Access denied: ${req.user.email} tried to open record ${record._id}`);
      return res.status(403).json({ message: "Access denied" });
    }

    const file = filePathFor(record.storedName);
    if (!file) {
      logger.error(`Record ${record._id} has an invalid stored name`);
      return res.status(500).json({ message: "This file is unavailable" });
    }
    try {
      await fs.promises.access(file);
    } catch {
      logger.error(`Record file is missing on disk: ${record._id}`);
      return res.status(404).json({ message: "The file could not be found" });
    }

    // Audit trail: who opened which patient's file
    logger.info(
      `Record FILE VIEWED: ${record._id} (patient ${record.patient}) by ${req.user.email} (${req.user.role})`
    );

    res.set({
      "Content-Type": record.fileType,
      "Content-Disposition": dispositionFor(record.fileName),
      "Cache-Control": "private, no-store",
    });
    res.sendFile(file, { cacheControl: false, etag: false, lastModified: false }, (err) => {
      if (err) logger.error(`Sending record file failed: ${err.message}`);
    });
  } catch (err) {
    logger.error(`Download record error: ${err.message}`);
    res.status(500).json({ message: "Failed to open the file" });
  }
};

// POST /api/medical-records (multipart: file, patient, title, description) - admin/doctor
exports.uploadRecord = async (req, res) => {
  const file = req.file;
  const discard = () => (file ? fs.promises.unlink(file.path).catch(() => {}) : null);
  // Any failure after the upload must also remove the file that is already on disk
  const reject = async (status, message) => {
    await discard();
    return res.status(status).json({ message });
  };

  try {
    if (!file) return reject(400, "Please choose a file to upload");

    const { patient: patientId, title, description } = req.body;

    if (!isObjectId(patientId)) return reject(400, "A valid patient is required");

    const cleanTitle = typeof title === "string" ? title.trim() : "";
    if (cleanTitle.length === 0 || cleanTitle.length > 120) {
      return reject(400, "Title is required (max 120 characters)");
    }
    if (description !== undefined && (typeof description !== "string" || description.length > 500)) {
      return reject(400, "Description can be up to 500 characters");
    }

    // The real type comes from the file content, never from its name or what the browser claims
    const mime = await detectFileType(file.path);
    if (!mime) return reject(400, "This file is not a valid PDF, PNG or JPG");

    const patient = await Patient.findById(patientId).select("_id");
    if (!patient) return reject(404, "Patient not found");

    const scope = await accessScope(req.user);
    if (!canAccess(scope, patient._id)) {
      logger.warn(`Access denied: ${req.user.email} tried to upload a record for patient ${patientId}`);
      return reject(403, "You can only add records for patients you have an appointment with");
    }

    const record = await MedicalRecord.create({
      patient: patient._id,
      title: cleanTitle,
      description: typeof description === "string" ? description.trim() : undefined,
      fileName: cleanFileName(file.originalname),
      storedName: file.filename,
      fileType: mime,
      size: file.size,
      uploadedBy: req.user._id,
    });

    logger.info(`Medical record uploaded: ${record._id} (patient ${patient._id}) by ${req.user.email}`);
    res.status(201).json(record);
  } catch (err) {
    await discard();
    logger.error(`Upload record error: ${err.message}`);
    res.status(500).json({ message: "Failed to upload the record" });
  }
};

// DELETE /api/medical-records/:id - admin any, doctor only the records they uploaded
exports.deleteRecord = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: "Invalid record id" });

    const record = await MedicalRecord.findById(req.params.id);
    if (!record) return res.status(404).json({ message: "Record not found" });

    if (req.user.role === "doctor" && record.uploadedBy.toString() !== req.user._id.toString()) {
      logger.warn(`Access denied: ${req.user.email} tried to delete record ${record._id}`);
      return res.status(403).json({ message: "Doctors can only delete records they uploaded" });
    }

    await record.deleteOne();

    // Remove the file only after the database entry is gone
    const file = filePathFor(record.storedName);
    if (file) {
      fs.promises.unlink(file).catch((err) => {
        logger.error(`Could not delete file of record ${record._id}: ${err.message}`);
      });
    }

    logger.warn(`Medical record DELETED: ${record._id} (${record.title}) by ${req.user.email}`);
    res.json({ message: "Record deleted" });
  } catch (err) {
    logger.error(`Delete record error: ${err.message}`);
    res.status(500).json({ message: "Failed to delete the record" });
  }
};