const { rateLimit } = require("express-rate-limit");
const { RedisStore } = require("rate-limit-redis");
const { getRedisClient, isRedisReady } = require("../config/redis");

// Builds a Redis-backed store when Redis is ready, allowing multiple backend replicas
// behind Nginx to share rate-limit counters safely. Falls back to memory in local dev.
const buildStore = (prefix) => {
  if (!isRedisReady()) return undefined;
  const redis = getRedisClient();
  if (!redis) return undefined;
  return new RedisStore({
    prefix: `vh:rl:${prefix}:`,
    sendCommand: (...args) => redis.call(...args),
  });
};

const createLimiter = ({ prefix, windowMs, max, message }) =>
  rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message },
    store: buildStore(prefix),
  });

const createLimiters = () => ({
  generalLimiter: createLimiter({
    prefix: "general",
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_GENERAL_MAX) || 300,
    message: "Too many requests, please try again later",
  }),
  authLimiter: createLimiter({
    prefix: "auth",
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_AUTH_MAX) || (process.env.NODE_ENV === "production" ? 15 : 100),
    message: "Too many authentication attempts, please try again after 15 minutes",
  }),
  sensitiveLimiter: createLimiter({
    prefix: "sensitive",
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_SENSITIVE_MAX) || 60,
    message: "Rate limit exceeded for sensitive operation, please try again later",
  }),
});

module.exports = { createLimiters };
