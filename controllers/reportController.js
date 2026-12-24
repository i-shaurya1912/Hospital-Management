const fs = require("fs");
const Appointment = require("../models/Appointment");
const Bill = require("../models/Bill");
const Department = require("../models/Department");
const Doctor = require("../models/Doctor");
const Patient = require("../models/Patient");
const Prescription = require("../models/Prescription");
const ReportJob = require("../models/ReportJob");
const Staff = require("../models/Staff");
const logger = require("../config/logger");
const { parseDate, todayString } = require("../utils/schedule");
const { getOrSet } = require("../services/cacheService");
const { enqueueReportJob } = require("../services/queueService");
const { generateHospitalReportPdf } = require("../services/pdfService");
const { storeBuffer, getLocalFilePath, getS3Stream, createPresignedDownloadUrl } = require("../services/storageService");
const { recordAudit } = require("../services/auditService");

const HOSPITAL_TZ = "Asia/Kolkata";
const DAY_MS = 24 * 60 * 60 * 1000;

const round2 = (n) => Math.round(n * 100) / 100;
const startOfToday = () => parseDate(todayString());

const statusCounts = async (filter) => {
  const rows = await Appointment.aggregate([
    { $match: filter },
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  const result = { scheduled: 0, completed: 0, cancelled: 0 };
  rows.forEach((r) => {
    result[r._id] = r.count;
  });
  return result;
};

const sumBills = async (match, expression) => {
  const [row] = await Bill.aggregate([
    { $match: match },
    { $group: { _id: null, total: { $sum: expression } } },
  ]);
  return row ? round2(row.total) : 0;
};

const collectedAmount = (match = {}) => sumBills(match, { $ifNull: ["$amountPaid", 0] });

const outstandingAmount = (match = {}) =>
  sumBills(
    { ...match, status: { $ne: "paid" } },
    { $subtract: ["$totalAmount", { $ifNull: ["$amountPaid", 0] }] }
  );

const monthlyRevenue = async () => {
  const [yearNow, monthNow] = todayString().split("-").map(Number);

  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(yearNow, monthNow - 1 - i, 1));
    months.push({
      y: d.getUTCFullYear(),
      m: d.getUTCMonth() + 1,
      label: d.toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
    });
  }

  const start = new Date(Date.UTC(months[0].y, months[0].m - 1, 1) - DAY_MS);

  const rows = await Bill.aggregate([
    { $unwind: "$payments" },
    { $match: { "payments.paidAt": { $gte: start } } },
    {
      $group: {
        _id: {
          y: { $year: { date: "$payments.paidAt", timezone: HOSPITAL_TZ } },
          m: { $month: { date: "$payments.paidAt", timezone: HOSPITAL_TZ } },
        },
        total: { $sum: "$payments.amount" },
      },
    },
  ]);

  return months.map(({ y, m, label }) => {
    const hit = rows.find((r) => r._id.y === y && r._id.m === m);
    return { month: label, revenue: hit ? round2(hit.total) : 0 };
  });
};

const countToday = (filter) => {
  const today = startOfToday();
  return Appointment.countDocuments({
    ...filter,
    status: { $ne: "cancelled" },
    date: { $gte: today, $lt: new Date(today.getTime() + DAY_MS) },
  });
};

const countUpcoming = (filter) =>
  Appointment.countDocuments({ ...filter, status: "scheduled", date: { $gte: startOfToday() } });

const upcomingAppointments = (filter) =>
  Appointment.find({ ...filter, status: "scheduled", date: { $gte: startOfToday() } })
    .sort({ date: 1 })
    .limit(5)
    .populate("patient", "name")
    .populate("doctor", "name specialization")
    .lean();

const emptySummary = (stats) => ({
  stats,
  appointmentsByStatus: { scheduled: 0, completed: 0, cancelled: 0 },
  upcoming: [],
});

const adminSummary = async () => {
  const [
    patients,
    doctors,
    departments,
    staffCount,
    totalAppointments,
    appointmentsToday,
    byStatus,
    revenue,
    pending,
    revenueByMonth,
    upcoming,
  ] = await Promise.all([
    Patient.countDocuments(),
    Doctor.countDocuments(),
    Department.countDocuments({ status: "active" }),
    Staff.countDocuments({ status: "active" }),
    Appointment.countDocuments(),
    countToday({}),
    statusCounts({}),
    collectedAmount(),
    outstandingAmount(),
    monthlyRevenue(),
    upcomingAppointments({}),
  ]);

  return {
    stats: {
      patients,
      doctors,
      departments,
      staff: staffCount,
      totalAppointments,
      appointmentsToday,
      revenue,
      pending,
    },
    appointmentsByStatus: byStatus,
    revenueByMonth,
    upcoming,
  };
};

const doctorSummary = async (user) => {
  const doctor = await Doctor.findOne({ user: user._id });
  if (!doctor) return emptySummary({ appointmentsToday: 0, upcoming: 0, completed: 0, patients: 0 });

  const filter = { doctor: doctor._id };
  const [appointmentsToday, upcomingCount, byStatus, upcoming, patientIds] = await Promise.all([
    countToday(filter),
    countUpcoming(filter),
    statusCounts(filter),
    upcomingAppointments(filter),
    Appointment.distinct("patient", filter),
  ]);

  return {
    stats: {
      appointmentsToday,
      upcoming: upcomingCount,
      completed: byStatus.completed,
      patients: patientIds.length,
    },
    appointmentsByStatus: byStatus,
    upcoming,
  };
};

const patientSummary = async (user) => {
  const patient = await Patient.findOne({ user: user._id });
  if (!patient) return emptySummary({ upcoming: 0, completed: 0, prescriptions: 0, pendingBills: 0 });

  const filter = { patient: patient._id };
  const [upcomingCount, byStatus, upcoming, prescriptions, pendingBills] = await Promise.all([
    countUpcoming(filter),
    statusCounts(filter),
    upcomingAppointments(filter),
    Prescription.countDocuments({ patient: patient._id }),
    outstandingAmount({ patient: patient._id }),
  ]);

  return {
    stats: { upcoming: upcomingCount, completed: byStatus.completed, prescriptions, pendingBills },
    appointmentsByStatus: byStatus,
    upcoming,
  };
};

// GET /api/reports/summary - Redis cache-aside (TTL 60s), invalidated on relevant writes
exports.getSummary = async (req, res) => {
  try {
    const { role, _id } = req.user;
    const cacheKey = role === "admin" ? "vh:summary:admin" : `vh:summary:${role}:${_id}`;

    const { data, cacheStatus } = await getOrSet(cacheKey, 60, async () => {
      if (role === "admin") return adminSummary();
      if (role === "doctor") return doctorSummary(req.user);
      return patientSummary(req.user);
    });

    res.set("X-Cache", cacheStatus);
    res.json(data);
  } catch (err) {
    logger.error(`Get summary error: ${err.message}`);
    res.status(500).json({ message: "Failed to load dashboard" });
  }
};

// GET /api/reports/jobs - admin only
exports.listReportJobs = async (req, res) => {
  try {
    const jobs = await ReportJob.find()
      .sort({ createdAt: -1 })
      .limit(25)
      .populate("requestedBy", "name email");
    res.json({ jobs });
  } catch (err) {
    logger.error(`List report jobs error: ${err.message}`);
    res.status(500).json({ message: "Failed to load report jobs" });
  }
};

// POST /api/reports/jobs - admin only. Uses BullMQ worker when Redis is ready; otherwise runs safely inline.
exports.createReportJob = async (req, res) => {
  try {
    const { type } = req.body;
    const reportJob = await ReportJob.create({
      requestedBy: req.user._id,
      type,
      status: "queued",
    });

    const queued = await enqueueReportJob({
      reportJobId: reportJob._id,
      type,
      requestedBy: req.user._id,
    });

    if (queued.queued) {
      reportJob.jobId = queued.jobId;
      await reportJob.save();
      await recordAudit({
        req,
        action: "REPORT_JOB_QUEUED",
        entityType: "ReportJob",
        entityId: reportJob._id,
        metadata: { type, mode: "bullmq" },
      });
      return res.status(202).json({ job: reportJob, mode: "async_queue" });
    }

    // Inline fallback when Redis worker isn't active in local dev
    const summaryData = await adminSummary();
    const appointments = await Appointment.find()
      .sort({ date: -1 })
      .limit(20)
      .populate("patient", "name")
      .populate("doctor", "name")
      .lean();

    const pdfBuffer = await generateHospitalReportPdf({
      type,
      summary: {
        "Total Patients": summaryData.stats.patients,
        "Total Doctors": summaryData.stats.doctors,
        "Active Departments": summaryData.stats.departments,
        "Revenue Collected": `INR ${summaryData.stats.revenue.toLocaleString("en-IN")}`,
        "Outstanding Dues": `INR ${summaryData.stats.pending.toLocaleString("en-IN")}`,
        "Appointments Today": summaryData.stats.appointmentsToday,
      },
      revenueByMonth: type === "appointments" ? [] : summaryData.revenueByMonth,
      rows:
        type === "revenue"
          ? []
          : appointments.map(
              (a) =>
                `${new Date(a.date).toISOString().slice(0, 10)} | ${a.timeSlot} | ${a.patient?.name || "-"} with ${a.doctor?.name || "-"} [${a.status}]`
            ),
    });

    const fileName = `verma-hospital-${type}-${new Date().toISOString().slice(0, 10)}.pdf`;
    const stored = await storeBuffer({
      buffer: pdfBuffer,
      contentType: "application/pdf",
      extension: "pdf",
      folder: "reports",
    });

    reportJob.status = "completed";
    reportJob.fileKey = stored.key;
    reportJob.storage = stored.storage;
    reportJob.fileName = fileName;
    reportJob.completedAt = new Date();
    await reportJob.save();

    await recordAudit({
      req,
      action: "REPORT_GENERATED",
      entityType: "ReportJob",
      entityId: reportJob._id,
      metadata: { type, mode: "inline_fallback" },
    });

    return res.status(201).json({ job: reportJob, mode: "inline_fallback" });
  } catch (err) {
    logger.error(`Create report job error: ${err.message}`);
    res.status(500).json({ message: "Failed to generate report" });
  }
};

// GET /api/reports/jobs/:id/download - admin only
exports.downloadReportJob = async (req, res) => {
  try {
    const job = await ReportJob.findById(req.params.id);
    if (!job) return res.status(404).json({ message: "Report job not found" });
    if (job.status !== "completed" || !job.fileKey) {
      return res.status(409).json({ message: "Report is not ready for download yet" });
    }

    if (job.storage === "s3") {
      const signed = await createPresignedDownloadUrl({
        storage: "s3",
        key: job.fileKey,
        fileName: job.fileName || "report.pdf",
        contentType: "application/pdf",
      });
      if (signed) return res.redirect(signed);
      const stream = await getS3Stream(job.fileKey);
      res.set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${job.fileName || "report.pdf"}"`,
      });
      return stream.pipe(res);
    }

    const file = getLocalFilePath(job.fileKey);
    if (!file) return res.status(404).json({ message: "Report file unavailable" });
    try {
      await fs.promises.access(file);
    } catch {
      return res.status(404).json({ message: "Report file missing on disk" });
    }

    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${job.fileName || "report.pdf"}"`,
      "Cache-Control": "private, no-store",
    });
    return res.sendFile(file);
  } catch (err) {
    logger.error(`Download report error: ${err.message}`);
    res.status(500).json({ message: "Failed to download report" });
  }
};
