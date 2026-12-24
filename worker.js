require("dotenv").config();

const mongoose = require("mongoose");
const { Worker } = require("bullmq");
const connectDB = require("./config/db");
const logger = require("./config/logger");
const { createRedisConnection, isRedisConfigured } = require("./config/redis");
const { QUEUE_NAMES } = require("./services/queueService");
const { sendEmail } = require("./services/emailService");
const { storeBuffer } = require("./services/storageService");
const { generateHospitalReportPdf } = require("./services/pdfService");
const Notification = require("./models/Notification");
const Appointment = require("./models/Appointment");
const Patient = require("./models/Patient");
const Doctor = require("./models/Doctor");
const Bill = require("./models/Bill");
const ReportJob = require("./models/ReportJob");

if (!isRedisConfigured()) {
  logger.error("REDIS_URL is required to run the BullMQ worker process.");
  process.exit(1);
}

const buildReportData = async (type) => {
  const [patients, doctors, appointments, bills] = await Promise.all([
    Patient.countDocuments(),
    Doctor.countDocuments(),
    Appointment.find().sort({ date: -1 }).limit(20).populate("patient", "name").populate("doctor", "name"),
    Bill.aggregate([
      {
        $group: {
          _id: null,
          billed: { $sum: "$totalAmount" },
          collected: { $sum: { $ifNull: ["$amountPaid", 0] } },
        },
      },
    ]),
  ]);

  const billed = Math.round((bills[0]?.billed || 0) * 100) / 100;
  const collected = Math.round((bills[0]?.collected || 0) * 100) / 100;
  const outstanding = Math.round((billed - collected) * 100) / 100;

  if (type === "revenue") {
    const revRows = await Bill.aggregate([
      { $unwind: "$payments" },
      {
        $group: {
          _id: {
            y: { $year: { date: "$payments.paidAt", timezone: "Asia/Kolkata" } },
            m: { $month: { date: "$payments.paidAt", timezone: "Asia/Kolkata" } },
          },
          total: { $sum: "$payments.amount" },
        },
      },
      { $sort: { "_id.y": 1, "_id.m": 1 } },
      { $limit: 12 },
    ]);
    return {
      summary: {
        "Total Billed": `INR ${billed.toLocaleString("en-IN")}`,
        "Total Collected": `INR ${collected.toLocaleString("en-IN")}`,
        Outstanding: `INR ${outstanding.toLocaleString("en-IN")}`,
        "Total Patients": patients,
      },
      revenueByMonth: revRows.map((r) => ({
        month: `${r._id.y}-${String(r._id.m).padStart(2, "0")}`,
        revenue: Math.round(r.total * 100) / 100,
      })),
      rows: [],
    };
  }

  return {
    summary: {
      "Total Patients": patients,
      "Total Doctors": doctors,
      "Recent Appointments": appointments.length,
      "Revenue Collected": `INR ${collected.toLocaleString("en-IN")}`,
    },
    rows: appointments.map(
      (a) =>
        `${new Date(a.date).toISOString().slice(0, 10)} | ${a.timeSlot} | ${a.patient?.name || "-"} with ${a.doctor?.name || "-"} [${a.status}]`
    ),
  };
};

const workers = [];
let sharedConn = null;

const registerWorker = (queueName, processor, concurrency = 5) => {
  const worker = new Worker(queueName, processor, {
    connection: sharedConn,
    concurrency,
  });

  worker.on("completed", (job) => {
    logger.info(`Worker completed [${queueName}] job=${job.id} name=${job.name}`);
  });

  worker.on("failed", (job, err) => {
    logger.error(
      `Worker failed [${queueName}] job=${job?.id} attempt=${job?.attemptsMade}: ${err.message}`
    );
  });

  worker.on("error", (err) => {
    logger.error(`Worker error [${queueName}]: ${err.message}`);
  });

  workers.push(worker);
  return worker;
};

const start = async () => {
  await connectDB();
  sharedConn = createRedisConnection("bullmq-worker");

  registerWorker(QUEUE_NAMES.EMAIL, async (job) => {
    return sendEmail(job.data);
  });

  registerWorker(QUEUE_NAMES.NOTIFICATIONS, async (job) => {
    const { userId, message, type, relatedId } = job.data;
    const notif = await Notification.create({ user: userId, message, type, relatedId });
    return { notificationId: notif._id };
  });

  registerWorker(QUEUE_NAMES.REMINDERS, async (job) => {
    const { appointmentId, userId, email, message } = job.data;
    const appt = await Appointment.findById(appointmentId).select("status");
    if (!appt || appt.status !== "scheduled") {
      return { skipped: true, reason: "Appointment no longer scheduled" };
    }
    if (userId) {
      await Notification.create({
        user: userId,
        message,
        type: "appointment",
        relatedId: appt._id,
      });
    }
    if (email) {
      await sendEmail({
        to: email,
        subject: "Appointment Reminder — Verma Hospital",
        text: message,
      });
    }
    return { reminded: true };
  });

  registerWorker(
    QUEUE_NAMES.REPORTS,
    async (job) => {
      const { reportJobId, type, requestedBy } = job.data;
      const reportDoc = await ReportJob.findById(reportJobId);
      if (!reportDoc) return { skipped: true };

      reportDoc.status = "processing";
      await reportDoc.save();

      try {
        const data = await buildReportData(type);
        const buffer = await generateHospitalReportPdf({ type, ...data });
        const fileName = `verma-hospital-${type}-${new Date().toISOString().slice(0, 10)}.pdf`;
        const stored = await storeBuffer({
          buffer,
          contentType: "application/pdf",
          extension: "pdf",
          folder: "reports",
        });

        reportDoc.status = "completed";
        reportDoc.fileKey = stored.key;
        reportDoc.storage = stored.storage;
        reportDoc.fileName = fileName;
        reportDoc.completedAt = new Date();
        reportDoc.error = null;
        await reportDoc.save();

        await Notification.create({
          user: requestedBy,
          message: `Your ${type} PDF report is ready to download.`,
          type: "general",
          relatedId: reportDoc._id,
        });

        return { reportJobId, fileName, storage: stored.storage };
      } catch (err) {
        reportDoc.status = "failed";
        reportDoc.error = err.message.slice(0, 500);
        await reportDoc.save();
        throw err;
      }
    },
    2
  );

  logger.info(`BullMQ worker running (${workers.length} queues active)`);
};

const shutdown = async (signal) => {
  logger.info(`Worker received ${signal}, shutting down gracefully...`);
  await Promise.allSettled(workers.map((w) => w.close()));
  if (sharedConn) await sharedConn.quit().catch(() => sharedConn.disconnect());
  await mongoose.disconnect().catch(() => {});
  process.exit(0);
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

start().catch((err) => {
  logger.error(`Worker failed to start: ${err.message}`);
  process.exit(1);
});
