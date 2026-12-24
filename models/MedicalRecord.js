const mongoose = require("mongoose");
const logger = require("../config/logger");

const medicalRecordSchema = new mongoose.Schema(
  {
    patient: { type: mongoose.Schema.Types.ObjectId, ref: "Patient", required: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 500 },
    fileName: { type: String, required: true, maxlength: 255 }, // original name, display only
    storedName: {
      type: String,
      required: true,
      match: /^[a-f0-9]{32}(\.(pdf|png|jpg|jpeg))?$/,
    },
    storage: { type: String, enum: ["local", "s3"], default: "local" },
    storageKey: { type: String, default: null }, // S3 object key when storage === "s3"
    fileType: { type: String, required: true, enum: ["application/pdf", "image/png", "image/jpeg"] },
    size: { type: Number, required: true, min: 0 },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.storedName; // internal disk name, clients never need it
        delete ret.storageKey; // internal S3 key, clients never need it
        delete ret.__v;
        return ret;
      },
    },
  }
);

medicalRecordSchema.index({ patient: 1, createdAt: -1 });
medicalRecordSchema.index({ uploadedBy: 1, createdAt: -1 });

const MedicalRecord = mongoose.model("MedicalRecord", medicalRecordSchema);

MedicalRecord.on("index", (err) => {
  if (err) logger.error(`MedicalRecord index error: ${err.message}`);
});

module.exports = MedicalRecord;
