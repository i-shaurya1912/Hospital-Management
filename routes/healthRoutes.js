const express = require("express");
const router = express.Router();
const { liveness, readiness } = require("../controllers/healthController");

router.get("/", liveness);
router.get("/ready", readiness);

module.exports = router;
