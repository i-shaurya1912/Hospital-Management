const express = require("express");
const router = express.Router();
const upload = require("../middleware/upload");
const {
  getRecords,
  getSignedUrl,
  downloadRecord,
  uploadRecord,
  deleteRecord,
} = require("../controllers/medicalRecordController");
const { protect, authorize } = require("../middleware/auth");
const { validateObjectId } = require("../middleware/validate");

router.use(protect);

const handleUpload = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (!err) return next();
    const messages = {
      LIMIT_FILE_SIZE: "The file is too large (maximum 10 MB)",
      LIMIT_UNEXPECTED_FILE: "Upload exactly one file in the 'file' field",
      LIMIT_FILE_COUNT: "Upload exactly one file",
    };
    res.status(400).json({ message: messages[err.code] || err.userMessage || "Upload failed" });
  });
};

router.get("/", getRecords);
router.get("/:id/signed-url", validateObjectId(), getSignedUrl);
router.get("/:id/file", validateObjectId(), downloadRecord);
router.post("/", authorize("admin", "doctor"), handleUpload, uploadRecord);
router.delete("/:id", authorize("admin", "doctor"), validateObjectId(), deleteRecord);

module.exports = router;
