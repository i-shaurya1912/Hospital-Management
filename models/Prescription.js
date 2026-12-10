const mongoose = require("mongoose");
const logger = require("../config/logger");

const medicineSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    dosage: { type: String, required: true, trim: true, maxlength: 50 },
    frequency: { type: String, required: true, trim: true, maxlength: 50 },
    duration: { type: String, required: true, trim: true, maxlength: 50 },
  },
  { _id: false }
);

const prescriptionSchema = new mongoose.Schema(
  {
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    doctor: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor", required: true },
    appointment: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment" },
    diagnosis: { type: String, trim: true, maxlength: 300 },
    medicines: {
      type: [medicineSchema],
      validate: [(list) => list.length >= 1 && list.length <= 20, "A prescription needs 1 to 20 medicines"],
    },
    notes: { type: String, trim: true, maxlength: 1000 },
  },
  { timestamps: true }
);

prescriptionSchema.index({ patient: 1, createdAt: -1 });
prescriptionSchema.index({ doctor: 1, createdAt: -1 });

const Prescription = mongoose.model("Prescription", prescriptionSchema);

Prescription.on("index", (err) => {
  if (err) logger.error(`Prescription index error: ${err.message}`);
});

module.exports = Prescription;