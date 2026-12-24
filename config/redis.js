const Redis = require("ioredis");
const logger = require("./logger");

let client = null;
let ready = false;
let warned = false;

const redisUrl = () => process.env.REDIS_URL || "";

const isRedisConfigured = () => Boolean(redisUrl());
const isRedisReady = () => Boolean(client && ready);

// Returns the shared Redis client for caching and rate limiting, or null if not configured
const getRedisClient = () => {
  if (!isRedisConfigured()) return null;
  if (client) return client;

  client = new Redis(redisUrl(), {
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    lazyConnect: false,
    retryStrategy: (times) => Math.min(times * 500, 10000),
  });

  client.on("ready", () => {
    ready = true;
    warned = false;
    logger.info("Redis connected and ready");
  });

  client.on("end", () => {
    ready = false;
  });

  client.on("error", (err) => {
    ready = false;
    if (!warned) {
      warned = true;
      logger.warn(`Redis unavailable (falling back gracefully): ${err.message}`);
    }
  });

  return client;
};

// Creates a dedicated connection required by BullMQ and Socket.IO Redis adapter
const createRedisConnection = (purpose = "bullmq") => {
  if (!isRedisConfigured()) return null;
  const conn = new Redis(redisUrl(), {
    maxRetriesPerRequest: purpose === "bullmq" ? null : 2,
    enableReadyCheck: false,
    retryStrategy: (times) => Math.min(times * 500, 10000),
  });
  conn.on("error", (err) => {
    logger.warn(`Redis (${purpose}) error: ${err.message}`);
  });
  return conn;
};

const closeRedis = async () => {
  if (!client) return;
  const active = client;
  client = null;
  ready = false;
  await active.quit().catch(() => active.disconnect());
};

module.exports = {
  isRedisConfigured,
  isRedisReady,
  getRedisClient,
  createRedisConnection,
  closeRedis,
};
