const mongoose = require("mongoose");
const { isRedisConfigured, isRedisReady } = require("../config/redis");
const { getCacheStats } = require("../services/cacheService");
const { activeDriver } = require("../services/storageService");
const { getQueueStats } = require("../services/queueService");
const { isSmtpConfigured } = require("../services/emailService");

const INSTANCE_ID = process.env.INSTANCE_ID || `api-${process.pid}`;

// GET /api/health — fast liveness probe
exports.liveness = (req, res) => {
  res.set("X-Instance-Id", INSTANCE_ID);
  res.json({
    status: "ok",
    service: "verma-hospital-api",
    instance: INSTANCE_ID,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
};

// GET /api/health/ready — readiness probe + observability snapshot
exports.readiness = async (req, res) => {
  const mongoReady = mongoose.connection.readyState === 1;
  const redisConfigured = isRedisConfigured();
  const redisReady = isRedisReady();
  const queues = await getQueueStats();

  res.set("X-Instance-Id", INSTANCE_ID);
  res.status(mongoReady ? 200 : 503).json({
    status: mongoReady ? "ready" : "degraded",
    instance: INSTANCE_ID,
    uptimeSeconds: Math.round(process.uptime()),
    dependencies: {
      mongodb: { connected: mongoReady },
      redis: { configured: redisConfigured, connected: redisReady },
      storage: { driver: activeDriver() },
      smtp: { configured: isSmtpConfigured() },
    },
    cache: getCacheStats(),
    queues,
    timestamp: new Date().toISOString(),
  });
};
