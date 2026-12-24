const { getRedisClient, isRedisReady } = require("../config/redis");
const logger = require("../config/logger");

const metrics = {
  hits: 0,
  misses: 0,
  writes: 0,
  invalidations: 0,
  errors: 0,
};

const getJson = async (key) => {
  if (!isRedisReady()) return null;
  try {
    const raw = await getRedisClient().get(key);
    if (raw === null) {
      metrics.misses += 1;
      return null;
    }
    metrics.hits += 1;
    return JSON.parse(raw);
  } catch (err) {
    metrics.errors += 1;
    logger.warn(`Cache GET failed for ${key}: ${err.message}`);
    return null;
  }
};

const setJson = async (key, value, ttlSeconds = 60) => {
  if (!isRedisReady()) return;
  try {
    await getRedisClient().set(key, JSON.stringify(value), "EX", ttlSeconds);
    metrics.writes += 1;
  } catch (err) {
    metrics.errors += 1;
    logger.warn(`Cache SET failed for ${key}: ${err.message}`);
  }
};

// Cache-aside pattern: return cached value on hit, otherwise compute, store with TTL, and return
const getOrSet = async (key, ttlSeconds, fetcher) => {
  const cached = await getJson(key);
  if (cached !== null) {
    return { data: cached, cacheStatus: "HIT" };
  }
  const fresh = await fetcher();
  await setJson(key, fresh, ttlSeconds);
  return { data: fresh, cacheStatus: "MISS" };
};

const del = async (...keys) => {
  if (!isRedisReady() || keys.length === 0) return;
  try {
    const deleted = await getRedisClient().del(...keys);
    metrics.invalidations += deleted;
  } catch (err) {
    metrics.errors += 1;
    logger.warn(`Cache DEL failed: ${err.message}`);
  }
};

// Non-blocking SCAN-based prefix deletion (never uses KEYS in production)
const delByPrefix = async (prefix) => {
  if (!isRedisReady()) return;
  const redis = getRedisClient();
  let cursor = "0";
  try {
    do {
      const [nextCursor, found] = await redis.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 100);
      cursor = nextCursor;
      if (found.length > 0) {
        const deleted = await redis.del(...found);
        metrics.invalidations += deleted;
      }
    } while (cursor !== "0");
  } catch (err) {
    metrics.errors += 1;
    logger.warn(`Cache prefix invalidation failed for ${prefix}: ${err.message}`);
  }
};

const invalidateDashboard = () => delByPrefix("vh:summary:");
const invalidateDoctors = () => Promise.all([delByPrefix("vh:doctors:"), delByPrefix("vh:slots:")]);
const invalidateDoctorSlots = (doctorId) => delByPrefix(`vh:slots:${doctorId}:`);
const invalidateDepartments = () => delByPrefix("vh:departments:");

const getCacheStats = () => ({
  connected: isRedisReady(),
  ...metrics,
});

module.exports = {
  getJson,
  setJson,
  getOrSet,
  del,
  delByPrefix,
  invalidateDashboard,
  invalidateDoctors,
  invalidateDoctorSlots,
  invalidateDepartments,
  getCacheStats,
};
