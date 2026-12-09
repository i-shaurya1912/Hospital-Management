const multer = require("multer");
const crypto = require("crypto");
const path = require("path");
const { UPLOAD_DIR } = require("../config/storage");

const ALLOWED_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg"];

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  // Random name with no extension: nothing the client sends decides the name on disk
  filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString("hex")),
});

// Quick early rejection by extension. The real check (file content) happens in the controller.
const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    const err = new Error("Unsupported file type");
    err.userMessage = "Only PDF, PNG and JPG files are allowed";
    return cb(err);
  }
  cb(null, true);
};

module.exports = multer({
  storage,
  fileFilter,
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 5 }, // 10 MB, one file
});