const winston = require("winston");
const path = require("path");
const fs = require("fs");

const logDir = path.join(__dirname, "..", "logs");
fs.mkdirSync(logDir, { recursive: true });

const instanceId = process.env.INSTANCE_ID || `pid-${process.pid}`;

const transports = [
  new winston.transports.File({
    filename: path.join(logDir, "error.log"),
    level: "error",
    maxsize: 5 * 1024 * 1024,
    maxFiles: 5,
  }),
  new winston.transports.File({
    filename: path.join(logDir, "combined.log"),
    maxsize: 10 * 1024 * 1024,
    maxFiles: 5,
  }),
];

// Always stream structured JSON logs to stdout in production/containers (12-factor app)
// and readable colorized logs in local development.
if (process.env.NODE_ENV === "production") {
  transports.push(
    new winston.transports.Console({
      format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
    })
  );
} else {
  transports.push(
    new winston.transports.Console({
      format: winston.format.combine(winston.format.colorize(), winston.format.simple()),
    })
  );
}

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || "info",
  defaultMeta: { service: "verma-hospital-api", instance: instanceId },
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json()
  ),
  transports,
});

module.exports = logger;
