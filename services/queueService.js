const { Queue } = require("bullmq");
const { createRedisConnection, isRedisConfigured, isRedisReady } = require("../config/redis");
const logger = require("../config/logger");

const QUEUE_NAMES = {
  EMAIL: "vh-email",
  NOTIFICATIONS: "vh-notifications",
  REMINDERS: "vh-reminders",
  REPORTS: "vh-reports",
};

const DEFAULT_JOB_OPTS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 2000 },
  removeOnComplete: { count: 200, age: 24 * 3600 },
  removeOnFail: { count: 500, age: 7 * 24 * 3600 },
};

const queues = {};
let connection = null;

const getConnection = () => {
  if (!isRedisConfigured()) return null;
  if (!connection) connection = createRedisConnection("bullmq-producer");
  return connection;
};

const getQueue = (name) => {
  const conn = getConnection();
  if (!conn) return null;
  if (!queues[name]) {
    queues[name] = new Queue(name, { connection: conn, defaultJobOptions: DEFAULT_JOB_OPTS });
    queues[name].on("error", (err) => logger.warn(`Queue ${name} error: ${err.message}`));
  }
  return queues[name];
};

const isQueueAvailable = () => isRedisConfigured() && isRedisReady();

// Enqueues a job if Redis/BullMQ is active; returns { queued: false } when unavailable so callers can degrade safely
const enqueue = async (queueName, jobName, data, opts = {}) => {
  const queue = getQueue(queueName);
  if (!queue || !isRedisReady()) {
    return { queued: false, reason: "Redis queue unavailable" };
  }
  try {
    const job = await queue.add(jobName, data, { ...DEFAULT_JOB_OPTS, ...opts });
    return { queued: true, jobId: job.id };
  } catch (err) {
    logger.warn(`Failed to enqueue ${queueName}:${jobName}: ${err.message}`);
    return { queued: false, reason: err.message };
  }
};

const enqueueEmail = (payload, opts = {}) =>
  enqueue(QUEUE_NAMES.EMAIL, "send-email", payload, opts);

const enqueueNotification = (payload, opts = {}) =>
  enqueue(QUEUE_NAMES.NOTIFICATIONS, "deliver-notification", payload, opts);

const enqueueAppointmentReminder = ({ appointmentId, runAt, payload }) => {
  const delay = Math.max(0, new Date(runAt).getTime() - Date.now());
  return enqueue(
    QUEUE_NAMES.REMINDERS,
    "appointment-reminder",
    { appointmentId: String(appointmentId), ...payload },
    {
      delay,
      jobId: `reminder-${appointmentId}`, // deduplication: one reminder per appointment
    }
  );
};

const enqueueReportJob = ({ reportJobId, type, requestedBy }) =>
  enqueue(
    QUEUE_NAMES.REPORTS,
    "generate-pdf-report",
    { reportJobId: String(reportJobId), type, requestedBy: String(requestedBy) },
    {
      jobId: `report-${reportJobId}`,
      attempts: 2,
    }
  );

const getQueueStats = async () => {
  if (!isQueueAvailable()) return { available: false, queues: {} };
  const result = {};
  for (const [label, name] of Object.entries(QUEUE_NAMES)) {
    try {
      const q = getQueue(name);
      const counts = await q.getJobCounts("waiting", "active", "completed", "failed", "delayed");
      result[label.toLowerCase()] = counts;
    } catch (err) {
      result[label.toLowerCase()] = { error: err.message };
    }
  }
  return { available: true, queues: result };
};

const closeQueues = async () => {
  for (const q of Object.values(queues)) {
    await q.close().catch(() => {});
  }
  if (connection) {
    await connection.quit().catch(() => connection.disconnect());
    connection = null;
  }
};

module.exports = {
  QUEUE_NAMES,
  isQueueAvailable,
  getQueue,
  enqueueEmail,
  enqueueNotification,
  enqueueAppointmentReminder,
  enqueueReportJob,
  getQueueStats,
  closeQueues,
};
