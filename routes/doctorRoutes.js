const express = require("express");
const router = express.Router();
const {
  getMyDoctorProfile,
  getDoctors,
  getDoctor,
  createDoctor,
  updateDoctor,
  deleteDoctor,
  getAvailableSlots,
} = require("../controllers/doctorController");
const { protect, authorize } = require("../middleware/auth");
const { validateObjectId } = require("../middleware/validate");

router.use(protect);

router.get("/me", authorize("doctor"), getMyDoctorProfile);
router.get("/", getDoctors);
router.get("/:id/slots", validateObjectId(), getAvailableSlots);
router.get("/:id", validateObjectId(), getDoctor);
router.post("/", authorize("admin"), createDoctor);
router.put("/:id", authorize("admin", "doctor"), validateObjectId(), updateDoctor);
router.delete("/:id", authorize("admin"), validateObjectId(), deleteDoctor);

module.exports = router;
