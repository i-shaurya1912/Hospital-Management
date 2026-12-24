const express = require("express");
const router = express.Router();
const {
  getStaff,
  createStaff,
  updateStaff,
  deleteStaff,
} = require("../controllers/staffController");
const { protect, authorize } = require("../middleware/auth");
const { validateBody, validateObjectId } = require("../middleware/validate");
const { staffSchema, staffUpdateSchema } = require("../validators/schemas");

router.use(protect);
router.use(authorize("admin"));

router.get("/", getStaff);
router.post("/", validateBody(staffSchema), createStaff);
router.put("/:id", validateObjectId(), validateBody(staffUpdateSchema), updateStaff);
router.delete("/:id", validateObjectId(), deleteStaff);

module.exports = router;
