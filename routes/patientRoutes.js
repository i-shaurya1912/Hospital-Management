const express = require("express");
const router = express.Router();
const {
  getMyProfile,
  updateMyProfile,
  getPatients,
  getPatient,
  createPatient,
  updatePatient,
  deletePatient,
} = require("../controllers/patientController");
const { protect, authorize } = require("../middleware/auth");
const { validateBody, validateObjectId } = require("../middleware/validate");
const { patientProfileUpdateSchema } = require("../validators/schemas");

router.use(protect);

router.get("/me", authorize("patient"), getMyProfile);
router.put("/me", authorize("patient"), validateBody(patientProfileUpdateSchema), updateMyProfile);

router.get("/", authorize("admin", "doctor"), getPatients);
router.get("/:id", validateObjectId(), getPatient);
router.post("/", authorize("admin", "doctor"), createPatient);
router.put("/:id", authorize("admin", "doctor"), validateObjectId(), updatePatient);
router.delete("/:id", authorize("admin"), validateObjectId(), deletePatient);

module.exports = router;
