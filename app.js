const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const mongoSanitize = require("express-mongo-sanitize");
const hpp = require("hpp");
const compression = require("compression");
const morgan = require("morgan");
const cookieParser = require("cookie-parser");
const swaggerUi = require("swagger-ui-express");

const logger = require("./config/logger");
const swaggerSpec = require("./config/swagger");
const { createLimiters } = require("./middleware/rateLimit");
const { AppError, notFoundHandler, errorHandler } = require("./middleware/errorHandler");

const healthRoutes = require("./routes/healthRoutes");
const authRoutes = require("./routes/authRoutes");
const patientRoutes = require("./routes/patientRoutes");
const doctorRoutes = require("./routes/doctorRoutes");
const departmentRoutes = require("./routes/departmentRoutes");
const staffRoutes = require("./routes/staffRoutes");
const appointmentRoutes = require("./routes/appointmentRoutes");
const billRoutes = require("./routes/billRoutes");
const medicalRecordRoutes = require("./routes/medicalRecordRoutes");
const prescriptionRoutes = require("./routes/prescriptionRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const reportRoutes = require("./routes/reportRoutes");
const auditLogRoutes = require("./routes/auditLogRoutes");

const INSTANCE_ID = process.env.INSTANCE_ID || `api-${process.pid}`;

const createApp = () => {
  const app = express();
  const CLIENT_ORIGIN = (process.env.CLIENT_URL || "http://localhost:5173").replace(/\/+$/, "");
  const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || CLIENT_ORIGIN)
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  // Behind Nginx reverse proxy / ALB: trust forwarded client IP and HTTPS protocol
  if (process.env.TRUST_PROXY === "true" || process.env.NODE_ENV === "production") {
    app.set("trust proxy", 1);
  }

  // Expose replica ID header so load balancing across backend-1 / backend-2 is observable
  app.use((req, res, next) => {
    res.set("X-Instance-Id", INSTANCE_ID);
    next();
  });

  // 1. Security headers (CSP adjusted only for Swagger UI docs page)
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );

  // 2. Strict CORS with credentials
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
        return cb(new AppError("Origin not allowed by CORS", 403, "CORS_FORBIDDEN"));
      },
      credentials: true,
      exposedHeaders: ["X-Instance-Id", "X-Cache"],
    })
  );

  // 3. CSRF defence for state-changing browser requests
  app.use((req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const origin = req.get("origin");
    if (origin && !ALLOWED_ORIGINS.includes(origin.replace(/\/+$/, ""))) {
      logger.warn(`Blocked ${req.method} ${req.originalUrl} from origin ${origin}`);
      return res.status(403).json({ message: "Request blocked" });
    }
    return next();
  });

  // 4. Body & cookie parsing
  app.use(express.json({ limit: "10kb" }));
  app.use(cookieParser());

  // 5. NoSQL injection & HTTP parameter pollution protection
  app.use(mongoSanitize());
  app.use(hpp());

  // 6. Response compression
  app.use(compression());

  // 7. Structured request logging (skip noisy health checks)
  if (process.env.NODE_ENV !== "test") {
    app.use(
      morgan("combined", {
        skip: (req) => req.path.startsWith("/api/health"),
        stream: { write: (message) => logger.info(message.trim()) },
      })
    );
  }

  // 8. Rate limiters (Redis-backed when Redis is ready, memory fallback otherwise)
  if (process.env.NODE_ENV !== "test") {
    const { generalLimiter, authLimiter, sensitiveLimiter } = createLimiters();
    app.use("/api", generalLimiter);
    app.use("/api/auth/login", authLimiter);
    app.use("/api/auth/register", authLimiter);
    app.use("/api/auth/change-password", authLimiter);
    app.use("/api/auth/refresh", authLimiter);
    app.use("/api/medical-records", sensitiveLimiter);
    app.use("/api/bills", sensitiveLimiter);
  }

  // Root & OpenAPI documentation
  app.get("/", (req, res) =>
    res.json({
      service: "Verma Hospital HMS API",
      version: "2.0.0",
      instance: INSTANCE_ID,
      docs: "/api/docs",
      health: "/api/health",
    })
  );
  app.get("/api/docs.json", (req, res) => res.json(swaggerSpec));
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec, { customSiteTitle: "Verma Hospital API Docs" }));

  // API Routes
  app.use("/api/health", healthRoutes);
  app.use("/api/auth", authRoutes);
  app.use("/api/patients", patientRoutes);
  app.use("/api/doctors", doctorRoutes);
  app.use("/api/departments", departmentRoutes);
  app.use("/api/staff", staffRoutes);
  app.use("/api/appointments", appointmentRoutes);
  app.use("/api/bills", billRoutes);
  app.use("/api/medical-records", medicalRecordRoutes);
  app.use("/api/prescriptions", prescriptionRoutes);
  app.use("/api/notifications", notificationRoutes);
  app.use("/api/reports", reportRoutes);
  app.use("/api/audit-logs", auditLogRoutes);

  // 404 & centralized error handler
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};

module.exports = { createApp };
