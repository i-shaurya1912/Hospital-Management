require("dotenv").config();

// Fail fast if critical configuration is missing
const requiredEnv = ["MONGO_URI", "JWT_SECRET", "CLIENT_URL"];
const missing = requiredEnv.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`Missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
if (process.env.JWT_SECRET.length < 32) {
  console.error("JWT_SECRET is too short (minimum 32 characters)");
  process.exit(1);
}

const http = require("http");
const mongoose = require("mongoose");
const connectDB = require("./config/db");
const logger = require("./config/logger");
const { getRedisClient, closeRedis } = require("./config/redis");
const { initSocket, closeSocket } = require("./services/socketService");
const { closeQueues } = require("./services/queueService");
const { createApp } = require("./app");

const PORT = Number(process.env.PORT) || 5000;
const CLIENT_ORIGIN = process.env.CLIENT_URL.replace(/\/+$/, "");

const start = async () => {
  await connectDB();

  // Initialize optional Redis client early (gracefully degrades if Redis is unreachable)
  getRedisClient();

  const app = createApp();
  const server = http.createServer(app);

  // Attach authenticated Socket.IO server (with Redis adapter when REDIS_URL is set)
  initSocket(server, CLIENT_ORIGIN);

  server.listen(PORT, () => {
    logger.info(
      `Verma Hospital API running on port ${PORT} (instance=${process.env.INSTANCE_ID || `api-${process.pid}`})`
    );
  });

  // Graceful shutdown for Docker/Kubernetes/Nginx rolling restarts
  const shutdown = async (signal) => {
    logger.info(`Received ${signal}, starting graceful shutdown...`);
    const forceTimer = setTimeout(() => {
      logger.error("Graceful shutdown timed out, exiting forcefully");
      process.exit(1);
    }, 10000);
    forceTimer.unref();

    server.close(async () => {
      await closeSocket().catch(() => {});
      await closeQueues().catch(() => {});
      await closeRedis().catch(() => {});
      await mongoose.disconnect().catch(() => {});
      logger.info("Graceful shutdown complete");
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
};

start().catch((err) => {
  logger.error(`Server failed to start: ${err.message}`);
  process.exit(1);
});
