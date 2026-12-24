const logger = require("../config/logger");

class AppError extends Error {
  constructor(message, statusCode = 500, code = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
  }
}

const notFoundHandler = (req, res) => {
  res.status(404).json({ message: "Route not found" });
};

// Centralized Express error handler — returns clean JSON, never stack traces in production
const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid JSON payload" });
  }

  if (err.name === "CastError") {
    return res.status(400).json({ message: "Invalid identifier format" });
  }

  if (err.code === 11000) {
    return res.status(409).json({ message: "A record with this unique value already exists" });
  }

  if (err.name === "ValidationError") {
    const first = Object.values(err.errors || {})[0];
    return res.status(400).json({ message: first?.message || "Validation failed" });
  }

  const status = err.statusCode || 500;
  if (status >= 500) {
    logger.error(`Unhandled error [${req.method} ${req.originalUrl}]: ${err.message}`);
  } else {
    logger.warn(`Operational error ${status} [${req.method} ${req.originalUrl}]: ${err.message}`);
  }

  return res.status(status).json({
    message: err.isOperational ? err.message : "Something went wrong on the server",
    ...(err.code ? { code: err.code } : {}),
  });
};

module.exports = { AppError, notFoundHandler, errorHandler };
