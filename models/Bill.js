const mongoose = require("mongoose");
const logger = require("../config/logger");

const billItemSchema = new mongoose.Schema(
  {
    description: { type: String, required: true, trim: true, maxlength: 200 },
    amount: { type: Number, required: true, min: 0.01 },
  },
  { _id: false }
);

// One entry per payment received. Never edited, only added.
const paymentSchema = new mongoose.Schema(
  {
    amount: { type: Number, required: true, min: 0.01 },
    method: { type: String, enum: ["cash", "card", "upi", "insurance"], required: true },
    paidAt: { type: Date, default: Date.now },
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { _id: false }
);

const billSchema = new mongoose.Schema(
  {
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    appointment: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment" },
    items: {
      type: [billItemSchema],
      validate: [(list) => list.length >= 1 && list.length <= 30, "A bill needs 1 to 30 items"],
    },
    totalAmount: { type: Number, required: true, min: 0.01 },
    amountPaid: { type: Number, default: 0, min: 0 },
    // Derived by the server from amountPaid, nobody sets it directly
    status: { type: String, enum: ["unpaid", "partial", "paid"], default: "unpaid" },
    payments: { type: [paymentSchema], default: [] },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    issuedDate: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

billSchema.index({ patient: 1, createdAt: -1 });
billSchema.index({ status: 1, createdAt: -1 });

// One bill per appointment (bills without an appointment are not affected)
billSchema.index(
  { appointment: 1 },
  { unique: true, partialFilterExpression: { appointment: { $type: "objectId" } } }
);

const Bill = mongoose.model("Bill", billSchema);

Bill.on("index", (err) => {
  if (err) logger.error(`Bill index error: ${err.message}`);
});

module.exports = Bill;