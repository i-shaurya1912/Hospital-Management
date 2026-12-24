const { Server } = require("socket.io");
const { createAdapter } = require("@socket.io/redis-adapter");
const jwt = require("jsonwebtoken");
const cookie = require("cookie");
const User = require("../models/User");
const logger = require("../config/logger");
const { COOKIE_NAME } = require("../config/session");
const { createRedisConnection, isRedisConfigured } = require("../config/redis");

let io = null;
let pubClient = null;
let subClient = null;

const parseCookies = (rawCookieHeader) => {
  if (!rawCookieHeader) return {};
  if (cookie && typeof cookie.parse === "function") return cookie.parse(rawCookieHeader);
  return Object.fromEntries(
    rawCookieHeader.split(";").map((part) => {
      const idx = part.indexOf("=");
      if (idx === -1) return [part.trim(), ""];
      return [part.slice(0, idx).trim(), decodeURIComponent(part.slice(idx + 1).trim())];
    })
  );
};

const extractSocketToken = (socket) => {
  const cookies = parseCookies(socket.handshake.headers?.cookie);
  if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME];
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === "string" && authToken.length > 0) return authToken;
  const header = socket.handshake.headers?.authorization;
  if (header && header.startsWith("Bearer ")) return header.split(" ")[1];
  return null;
};

const initSocket = (httpServer, clientOrigin) => {
  io = new Server(httpServer, {
    cors: {
      origin: clientOrigin,
      credentials: true,
    },
    transports: ["websocket", "polling"],
  });

  // Shared Redis pub/sub adapter so events propagate seamlessly across multiple backend instances
  if (isRedisConfigured()) {
    try {
      pubClient = createRedisConnection("socket-pub");
      subClient = createRedisConnection("socket-sub");
      io.adapter(createAdapter(pubClient, subClient));
      logger.info("Socket.IO Redis adapter enabled");
    } catch (err) {
      logger.warn(`Socket.IO Redis adapter skipped: ${err.message}`);
    }
  }

  // Authenticate every WebSocket connection using the exact same JWT rules as HTTP routes
  io.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (!token) return next(new Error("Authentication required"));

      const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
      const user = await User.findById(decoded.id).select("_id email role tokenVersion mustChangePassword");
      if (!user) return next(new Error("User not found"));
      if ((decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) return next(new Error("Session expired"));

      socket.user = {
        id: user._id.toString(),
        email: user.email,
        role: user.role,
      };
      return next();
    } catch {
      return next(new Error("Invalid or expired token"));
    }
  });

  io.on("connection", (socket) => {
    const { id, role } = socket.user;
    // Strict room isolation: users can only receive messages sent to their own user room or role room
    socket.join(`user:${id}`);
    socket.join(`role:${role}`);
    logger.info(`Socket connected: user=${id} role=${role}`);

    socket.on("disconnect", (reason) => {
      logger.info(`Socket disconnected: user=${id} reason=${reason}`);
    });
  });

  return io;
};

const emitToUser = (userId, event, payload) => {
  if (!io || !userId) return;
  io.to(`user:${String(userId)}`).emit(event, payload);
};

const emitToRole = (role, event, payload) => {
  if (!io || !role) return;
  io.to(`role:${role}`).emit(event, payload);
};

const closeSocket = async () => {
  if (io) {
    await new Promise((resolve) => io.close(resolve));
    io = null;
  }
  if (pubClient) await pubClient.quit().catch(() => pubClient.disconnect());
  if (subClient) await subClient.quit().catch(() => subClient.disconnect());
  pubClient = null;
  subClient = null;
};

const getIO = () => io;

module.exports = { initSocket, emitToUser, emitToRole, closeSocket, getIO };
