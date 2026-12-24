const express = require("express");
const router = express.Router();
const {
  getBills,
  getBill,
  downloadBillPdf,
  createBill,
  updateBill,
  addPayment,
  deleteBill,
} = require("../controllers/billController");
const { protect, authorize } = require("../middleware/auth");
const { validateObjectId } = require("../middleware/validate");

router.use(protect);

router.get("/", authorize("admin", "patient"), getBills);
router.get("/:id/pdf", authorize("admin", "patient"), validateObjectId(), downloadBillPdf);
router.get("/:id", authorize("admin", "patient"), validateObjectId(), getBill);
router.post("/", authorize("admin"), createBill);
router.put("/:id", authorize("admin"), validateObjectId(), updateBill);
router.post("/:id/payments", authorize("admin"), validateObjectId(), addPayment);
router.delete("/:id", authorize("admin"), validateObjectId(), deleteBill);

module.exports = router;
