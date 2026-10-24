const Appointment = require("../models/Appointment");
const Bill = require("../models/Bill");
const Doctor = require("../models/Doctor");
const Patient = require("../models/Patient");
const Prescription = require("../models/Prescription");
const logger = require("../config/logger");
const { parseDate, todayString } = require("../utils/schedule");

const HOSPITAL_TZ = "Asia/Kolkata";
const DAY_MS = 24 * 60 * 60 * 1000;

const round2 = (n) => Math.round(n * 100) / 100;

// Today in hospital time, as the UTC-midnight Date that appointments are stored with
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

// Adds up an expression over all bills that match
const sumBills = async (match, expression) => {
  const [row] = await Bill.aggregate([
    { $match: match },
    { $group: { _id: null, total: { $sum: expression } } },
  ]);
  return row ? round2(row.total) : 0;
};

// Money actually received
const collectedAmount = (match = {}) => sumBills(match, { $ifNull: ["$amountPaid", 0] });

// Billed but not received yet
const outstandingAmount = (match = {}) =>
  sumBills(
    { ...match, status: { $ne: "paid" } },
    { $subtract: ["$totalAmount", { $ifNull: ["$amountPaid", 0] }] }
  );

// Money received per month for the last 6 months (hospital time). Months with no payments show 0.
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

  // One extra day of margin at the start; rows outside the 6 months are ignored below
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

// The dashboard only needs names, so we do not populate phone, address and so on
const upcomingAppointments = (filter) =>
  Appointment.find({ ...filter, status: "scheduled", date: { $gte: startOfToday() } })
    .sort({ date: 1 })
    .limit(5)
    .populate("patient", "name")
    .populate("doctor", "name specialization");

const emptySummary = (stats) => ({
  stats,
  appointmentsByStatus: { scheduled: 0, completed: 0, cancelled: 0 },
  upcoming: [],
});

const adminSummary = async () => {
  const [patients, doctors, appointmentsToday, byStatus, revenue, pending, revenueByMonth, upcoming] =
    await Promise.all([
      Patient.countDocuments(),
      Doctor.countDocuments(),
      countToday({}),
      statusCounts({}),
      collectedAmount(),
      outstandingAmount(),
      monthlyRevenue(),
      upcomingAppointments({}),
    ]);

  return {
    stats: { patients, doctors, appointmentsToday, revenue, pending },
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

// GET /api/reports/summary - different data for each role
exports.getSummary = async (req, res) => {
  try {
    const { role } = req.user;
    let summary;
    if (role === "admin") summary = await adminSummary();
    else if (role === "doctor") summary = await doctorSummary(req.user);
    else summary = await patientSummary(req.user);
    res.json(summary);
  } catch (err) {
    logger.error(`Get summary error: ${err.message}`);
    res.status(500).json({ message: "Failed to load dashboard" });
  }
};