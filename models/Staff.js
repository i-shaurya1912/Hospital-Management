const mongoose = require("mongoose");

const staffSchema = new mongoose.Schema(
  {
    employeeId: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 20 },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 120 },
    phone: { type: String, required: true, trim: true, maxlength: 20 },
    role: {
      type: String,
      enum: ["nurse", "receptionist", "pharmacist", "lab_tech", "technician", "accountant", "support"],
      required: true,
    },
    department: { type: mongoose.Schema.Types.ObjectId, ref: "Department", default: null },
    shift: {
      type: String,
      enum: ["morning", "evening", "night", "rotational"],
      default: "morning",
    },
    status: { type: String, enum: ["active", "on_leave", "inactive"], default: "active" },
    joinedAt: { type: Date, default: Date.now },
    notes: { type: String, trim: true, maxlength: 400 },
  },
  { timestamps: true }
);

staffSchema.index({ role: 1, status: 1 });
staffSchema.index({ department: 1 });
staffSchema.index({ name: 1 });

module.exports = mongoose.model("Staff", staffSchema);
