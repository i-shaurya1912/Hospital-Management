const express = require("express");
const router = express.Router();
const {
  getSummary,
  listReportJobs,
  createReportJob,
  downloadReportJob,
} = require("../controllers/reportController");
const { protect, authorize } = require("../middleware/auth");
const { validateBody, validateObjectId } = require("../middleware/validate");
const { reportJobCreateSchema } = require("../validators/schemas");

router.use(protect);

router.get("/summary", getSummary);
router.get("/jobs", authorize("admin"), listReportJobs);
router.post("/jobs", authorize("admin"), validateBody(reportJobCreateSchema), createReportJob);
router.get("/jobs/:id/download", authorize("admin"), validateObjectId(), downloadReportJob);

module.exports = router;
