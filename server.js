require("dotenv").config();

// Startup check: do not start without the settings that matter
const requiredEnv = ["MONGO_URI", "JWT_SECRET", "CLIENT_URL"];
const missing = requiredEnv.filter((key) => !process.env[key]);
if (missing.length) {
  console.error(`❌ Missing environment variables: ${missing.join(", ")}`);
  process.exit(1);
}
if (process.env.JWT_SECRET.length < 32) {
  console.error("❌ JWT_SECRET is too short (minimum 32 characters)");
  process.exit(1);
}

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mongoSanitize = require("express-mongo-sanitize");
const hpp = require("hpp");
const compression = require("compression");
const morgan = require("morgan");
const cookieParser = require("cookie-parser");

const connectDB = require("./config/db");
const logger = require("./config/logger");

const authRoutes = require("./routes/authRoutes");
const patientRoutes = require("./routes/patientRoutes");
const doctorRoutes = require("./routes/doctorRoutes");
const appointmentRoutes = require("./routes/appointmentRoutes");
const billRoutes = require("./routes/billRoutes");
const medicalRecordRoutes = require("./routes/medicalRecordRoutes");
const prescriptionRoutes = require("./routes/prescriptionRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const reportRoutes = require("./routes/reportRoutes");

const app = express();

// Our own website's address, without a trailing slash
const CLIENT_ORIGIN = process.env.CLIENT_URL.replace(/\/+$/, "");

// 1. Security headers first
app.use(helmet());

// 2. CORS: only our own frontend may call the API, and it may send the login cookie
app.use(cors({ origin: CLIENT_ORIGIN, credentials: true }));

// 3. CSRF defence: a browser always sends an Origin header on writes (POST, PUT, DELETE).
//    If it names some other website, the request is refused. Scripts and tools send no Origin.
app.use((req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  if (origin && origin !== CLIENT_ORIGIN) {
    logger.warn(`Blocked ${req.method} ${req.originalUrl} from origin ${origin}`);
    return res.status(403).json({ message: "Request blocked" });
  }
  next();
});

// 4. Body and cookie parsing (JSON over 10 KB is refused)
app.use(express.json({ limit: "10kb" }));
app.use(cookieParser());

// 5. Remove MongoDB operators ($gt, $ne ...) from input
app.use(mongoSanitize());

// 6. HTTP parameter pollution
app.use(hpp());

// 7. Compression
app.use(compression());

// 8. Request log through Winston
app.use(
  morgan("combined", {
    stream: { write: (message) => logger.info(message.trim()) },
  })
);

// 9. General rate limit
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: { message: "Too many requests, please try again later" },
});
app.use("/api", generalLimiter);

// 10. Strict limit on login and signup (brute force)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === "production" ? 10 : 100,
  message: { message: "Too many login attempts, please try again after 15 minutes" },
});
app.use("/api/auth/login", authLimiter);
app.use("/api/auth/register", authLimiter);

// Health check
app.get("/", (req, res) => res.send("Verma Hospital API is running"));

// Routes. Uploaded files are NOT served from a public folder; they go through the records API.
app.use("/api/auth", authRoutes);
app.use("/api/patients", patientRoutes);
app.use("/api/doctors", doctorRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/bills", billRoutes);
app.use("/api/medical-records", medicalRoutes());
app.use("/api/prescriptions", prescriptionRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/reports", reportRoutes);

function medicalRoutes() {
  return medicalRecordRoutes;
}

// 404 for unknown URLs
app.use((req, res) => {
  res.status(404).json({ message: "Route not found" });
});

// Last safety net: clean JSON, never a stack trace
app.use((err, req, res, next) => {
  logger.error(`Unhandled error: ${err.message}`);
  res.status(500).json({ message: "Something went wrong on the server" });
});

const PORT = process.env.PORT || 5000;

connectDB().then(() => {
  app.listen(PORT, () => logger.info(`Server running on port ${PORT}`));
});