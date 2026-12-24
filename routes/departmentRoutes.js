const express = require("express");
const router = express.Router();
const {
  getDepartments,
  createDepartment,
  updateDepartment,
  deleteDepartment,
} = require("../controllers/departmentController");
const { protect, authorize } = require("../middleware/auth");
const { validateBody, validateObjectId } = require("../middleware/validate");
const { departmentSchema, departmentUpdateSchema } = require("../validators/schemas");

router.use(protect);

router.get("/", getDepartments);
router.post("/", authorize("admin"), validateBody(departmentSchema), createDepartment);
router.put("/:id", authorize("admin"), validateObjectId(), validateBody(departmentUpdateSchema), updateDepartment);
router.delete("/:id", authorize("admin"), validateObjectId(), deleteDepartment);

module.exports = router;
