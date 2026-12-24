const express = require("express");
const router = express.Router();
const {
  getAppointments,
  getAppointment,
  createAppointment,
  updateAppointment,
  deleteAppointment,
} = require("../controllers/appointmentController");
const { protect, authorize } = require("../middleware/auth");
const { validateObjectId } = require("../middleware/validate");

router.use(protect);

router.get("/", getAppointments);
router.get("/:id", validateObjectId(), getAppointment);
router.post("/", authorize("admin", "patient"), createAppointment);
router.put("/:id", validateObjectId(), updateAppointment);
router.delete("/:id", authorize("admin"), validateObjectId(), deleteAppointment);

module.exports = router;
