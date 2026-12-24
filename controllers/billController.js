const mongoose = require("mongoose");
const Bill = require("../models/Bill");
const Patient = require("../models/Patient");
const Appointment = require("../models/Appointment");
const Notification = require("../models/Notification");
const logger = require("../config/logger");
const { createNotification } = require("./notificationController");
const { invalidateDashboard } = require("../services/cacheService");
const { generateInvoicePdf } = require("../services/pdfService");
const { recordAudit } = require("../services/auditService");

const METHODS = ["cash", "card", "upi", "insurance"];
const STATUSES = ["unpaid", "partial", "paid"];
const MAX_ITEMS = 30;
const MAX_AMOUNT = 10000000;

const isObjectId = (value) => typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
const round2 = (n) => Math.round(n * 100) / 100;
const rupees = (amount) => `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const toPaise = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > MAX_AMOUNT) {
    return null;
  }
  const paise = Math.round(value * 100);
  if (Math.abs(value * 100 - paise) > 1e-6) return null;
  return paise;
};

const cleanItems = (items) => {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) {
    return { error: `Add between 1 and ${MAX_ITEMS} bill items` };
  }

  const clean = [];
  let totalPaise = 0;

  for (const item of items) {
    const description = typeof item?.description === "string" ? item.description.trim() : "";
    if (description.length === 0 || description.length > 200) {
      return { error: "Each item needs a description (max 200 characters)" };
    }
    const paise = toPaise(item.amount);
    if (paise === null) {
      return { error: "Each item amount must be a positive number with at most 2 decimals" };
    }
    clean.push({ description, amount: paise / 100 });
    totalPaise += paise;
  }

  return { items: clean, total: totalPaise / 100 };
};

const notifyPatient = async (patientId, message, billId) => {
  const patient = await Patient.findById(patientId);
  if (!patient?.user) return;
  await createNotification({ userId: patient.user, message, type: "billing", relatedId: billId });
};

const populateBill = (query) =>
  query.populate("patient", "name phone").populate("appointment", "date timeSlot");

// GET /api/bills
exports.getBills = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 50);

    const scope = {};
    if (req.user.role === "patient") {
      const patient = await Patient.findOne({ user: req.user._id });
      if (!patient) {
        return res.json({
          bills: [],
          total: 0,
          page: 1,
          pages: 1,
          summary: { billed: 0, collected: 0, outstanding: 0 },
        });
      }
      scope.patient = patient._id;
    } else if (isObjectId(req.query.patient)) {
      scope.patient = new mongoose.Types.ObjectId(req.query.patient);
    }

    const filter = { ...scope };
    if (STATUSES.includes(req.query.status)) filter.status = req.query.status;

    const query = populateBill(
      Bill.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
    );
    if (req.user.role === "patient") query.select("-createdBy -payments.receivedBy");

    const [bills, total, sums] = await Promise.all([
      query,
      Bill.countDocuments(filter),
      Bill.aggregate([
        { $match: scope },
        {
          $group: {
            _id: null,
            billed: { $sum: "$totalAmount" },
            collected: { $sum: { $ifNull: ["$amountPaid", 0] } },
          },
        },
      ]),
    ]);

    const billed = round2(sums[0]?.billed ?? 0);
    const collected = round2(sums[0]?.collected ?? 0);

    res.json({
      bills,
      total,
      page,
      pages: Math.max(Math.ceil(total / limit), 1),
      summary: { billed, collected, outstanding: round2(billed - collected) },
    });
  } catch (err) {
    logger.error(`Get bills error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch bills" });
  }
};

// GET /api/bills/:id
exports.getBill = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: "Invalid bill id" });

    const query = Bill.findById(req.params.id);
    if (req.user.role === "patient") query.select("-createdBy -payments.receivedBy");
    const bill = await query;
    if (!bill) return res.status(404).json({ message: "Bill not found" });

    if (req.user.role === "patient") {
      const patient = await Patient.findOne({ user: req.user._id });
      if (!patient || bill.patient.toString() !== patient._id.toString()) {
        logger.warn(`Access denied: ${req.user.email} tried to read bill ${bill._id}`);
        return res.status(403).json({ message: "Access denied" });
      }
    }

    await bill.populate([
      { path: "patient", select: "name phone" },
      { path: "appointment", select: "date timeSlot" },
    ]);
    res.json(bill);
  } catch (err) {
    logger.error(`Get bill error: ${err.message}`);
    res.status(500).json({ message: "Failed to fetch bill" });
  }
};

// GET /api/bills/:id/pdf - server-side PDF invoice generation
exports.downloadBillPdf = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: "Invalid bill id" });

    const bill = await populateBill(Bill.findById(req.params.id)).lean();
    if (!bill) return res.status(404).json({ message: "Bill not found" });

    if (req.user.role === "patient") {
      const patient = await Patient.findOne({ user: req.user._id });
      if (!patient || String(bill.patient?._id || bill.patient) !== patient._id.toString()) {
        return res.status(403).json({ message: "Access denied" });
      }
    }

    const pdf = await generateInvoicePdf(bill);
    const ref = `INV-${String(bill._id).slice(-6).toUpperCase()}`;
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${ref}.pdf"`,
      "Cache-Control": "private, no-store",
    });
    res.send(pdf);
  } catch (err) {
    logger.error(`Bill PDF error: ${err.message}`);
    res.status(500).json({ message: "Failed to generate invoice PDF" });
  }
};

// POST /api/bills
exports.createBill = async (req, res) => {
  try {
    const { patient: patientId, appointment: appointmentId, items } = req.body;

    if (!isObjectId(patientId)) return res.status(400).json({ message: "A valid patient is required" });
    const patient = await Patient.findById(patientId);
    if (!patient) return res.status(404).json({ message: "Patient not found" });

    const cleaned = cleanItems(items);
    if (cleaned.error) return res.status(400).json({ message: cleaned.error });

    let appointment = null;
    if (appointmentId !== undefined && appointmentId !== null && appointmentId !== "") {
      if (!isObjectId(appointmentId)) {
        return res.status(400).json({ message: "Invalid appointment" });
      }
      appointment = await Appointment.findById(appointmentId);
      if (!appointment || appointment.patient.toString() !== patient._id.toString()) {
        return res.status(400).json({ message: "This appointment does not belong to the patient" });
      }
      if (await Bill.exists({ appointment: appointment._id })) {
        return res.status(409).json({ message: "A bill already exists for this appointment" });
      }
    }

    const bill = await Bill.create({
      patient: patient._id,
      appointment: appointment?._id,
      items: cleaned.items,
      totalAmount: cleaned.total,
      createdBy: req.user._id,
    });

    await invalidateDashboard();
    await recordAudit({
      req,
      action: "BILL_CREATED",
      entityType: "Bill",
      entityId: bill._id,
      metadata: { totalAmount: bill.totalAmount },
    });

    logger.info(`Bill created: ${bill._id} (${rupees(bill.totalAmount)}) by ${req.user.email}`);
    await notifyPatient(
      patient._id,
      `A new bill of ${rupees(bill.totalAmount)} has been generated for you`,
      bill._id
    );

    res.status(201).json(bill);
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: "A bill already exists for this appointment" });
    }
    logger.error(`Create bill error: ${err.message}`);
    res.status(400).json({ message: "Failed to create the bill" });
  }
};

// PUT /api/bills/:id
exports.updateBill = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: "Invalid bill id" });

    if (Object.keys(req.body).some((key) => key !== "items")) {
      return res.status(400).json({ message: "Only the bill items can be edited" });
    }
    const cleaned = cleanItems(req.body.items);
    if (cleaned.error) return res.status(400).json({ message: cleaned.error });

    const bill = await Bill.findOneAndUpdate(
      { _id: req.params.id, amountPaid: 0 },
      { $set: { items: cleaned.items, totalAmount: cleaned.total } },
      { new: true, runValidators: true }
    );

    if (!bill) {
      const exists = await Bill.exists({ _id: req.params.id });
      return exists
        ? res.status(409).json({ message: "A bill with recorded payments cannot be edited" })
        : res.status(404).json({ message: "Bill not found" });
    }

    await invalidateDashboard();
    logger.info(`Bill updated: ${bill._id} by ${req.user.email}`);
    res.json(bill);
  } catch (err) {
    logger.error(`Update bill error: ${err.message}`);
    res.status(400).json({ message: "Failed to update the bill" });
  }
};

// POST /api/bills/:id/payments
exports.addPayment = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: "Invalid bill id" });

    const paise = toPaise(req.body.amount);
    if (paise === null) {
      return res.status(400).json({ message: "Enter a valid payment amount (at most 2 decimals)" });
    }
    if (!METHODS.includes(req.body.method)) {
      return res.status(400).json({ message: "Choose a valid payment method" });
    }

    const bill = await Bill.findById(req.params.id);
    if (!bill) return res.status(404).json({ message: "Bill not found" });

    const balance = round2(bill.totalAmount - bill.amountPaid);
    if (balance <= 0) return res.status(400).json({ message: "This bill is already fully paid" });

    const amount = paise / 100;
    if (amount > balance) {
      return res
        .status(400)
        .json({ message: `The payment is more than the balance due (${rupees(balance)})` });
    }

    const payment = { amount, method: req.body.method, paidAt: new Date(), receivedBy: req.user._id };
    const paidSoFar = { $ifNull: ["$amountPaid", 0] };
    const paidAfter = { $round: [{ $add: [paidSoFar, amount] }, 2] };

    const updated = await Bill.collection.findOneAndUpdate(
      { _id: bill._id, $expr: { $lte: [paidAfter, "$totalAmount"] } },
      [
        {
          $set: {
            amountPaid: paidAfter,
            payments: {
              $concatArrays: [{ $ifNull: ["$payments", []] }, [{ $literal: payment }]],
            },
          },
        },
        {
          $set: {
            status: {
              $switch: {
                branches: [
                  { case: { $gte: ["$amountPaid", "$totalAmount"] }, then: "paid" },
                  { case: { $gt: ["$amountPaid", 0] }, then: "partial" },
                ],
                default: "unpaid",
              },
            },
            updatedAt: "$$NOW",
          },
        },
      ],
      { returnDocument: "after", includeResultMetadata: false }
    );

    if (!updated) {
      return res
        .status(409)
        .json({ message: "The balance changed while saving. Please reload and try again." });
    }

    const fresh = await populateBill(Bill.findById(bill._id));
    const newBalance = round2(fresh.totalAmount - fresh.amountPaid);

    await invalidateDashboard();
    await recordAudit({
      req,
      action: "PAYMENT_RECORDED",
      entityType: "Bill",
      entityId: bill._id,
      metadata: { amount, method: payment.method, status: fresh.status },
    });

    logger.info(
      `Payment recorded: ${rupees(amount)} (${payment.method}) on bill ${bill._id} by ${req.user.email}`
    );
    await notifyPatient(
      bill.patient,
      newBalance === 0
        ? `Payment of ${rupees(amount)} received. Your bill is now fully paid.`
        : `Payment of ${rupees(amount)} received. Balance due: ${rupees(newBalance)}.`,
      bill._id
    );

    res.status(201).json(fresh);
  } catch (err) {
    logger.error(`Add payment error: ${err.message}`);
    res.status(500).json({ message: "Failed to record the payment" });
  }
};

// DELETE /api/bills/:id - admin only, unpaid bills only
exports.deleteBill = async (req, res) => {
  try {
    if (!isObjectId(req.params.id)) return res.status(400).json({ message: "Invalid bill id" });

    const bill = await Bill.findOneAndDelete({ _id: req.params.id, amountPaid: 0 });
    if (!bill) {
      const exists = await Bill.exists({ _id: req.params.id });
      return exists
        ? res.status(409).json({ message: "A bill with recorded payments cannot be deleted" })
        : res.status(404).json({ message: "Bill not found" });
    }

    await invalidateDashboard();
    await recordAudit({
      req,
      action: "BILL_DELETED",
      entityType: "Bill",
      entityId: bill._id,
      metadata: { totalAmount: bill.totalAmount },
    });

    logger.warn(`Bill DELETED: ${bill._id} (${rupees(bill.totalAmount)}) by ${req.user.email}`);
    try {
      await Notification.deleteMany({ type: "billing", relatedId: bill._id });
    } catch (cleanupErr) {
      logger.error(`Could not clean up notifications of bill ${bill._id}: ${cleanupErr.message}`);
    }

    res.json({ message: "Bill deleted" });
  } catch (err) {
    logger.error(`Delete bill error: ${err.message}`);
    res.status(500).json({ message: "Failed to delete bill" });
  }
};
