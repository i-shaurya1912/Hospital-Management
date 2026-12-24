const express = require("express");
const router = express.Router();
const {
  getPrescriptions,
  downloadPrescriptionPdf,
  createPrescription,
  deletePrescription,
} = require("../controllers/prescriptionController");
const { protect, authorize } = require("../middleware/auth");
const { validateObjectId } = require("../middleware/validate");

router.use(protect);

router.get("/", getPrescriptions);
router.get("/:id/pdf", validateObjectId(), downloadPrescriptionPdf);
router.post("/", authorize("doctor"), createPrescription);
router.delete("/:id", authorize("admin", "doctor"), validateObjectId(), deletePrescription);

module.exports = router;
