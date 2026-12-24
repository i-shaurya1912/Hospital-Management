const mongoose = require("mongoose");

const departmentSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 12 },
    description: { type: String, trim: true, maxlength: 400 },
    headDoctor: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor", default: null },
    floor: { type: String, trim: true, maxlength: 40 },
    phone: { type: String, trim: true, maxlength: 20 },
    status: { type: String, enum: ["active", "inactive"], default: "active" },
  },
  { timestamps: true }
);

departmentSchema.index({ status: 1, name: 1 });

module.exports = mongoose.model("Department", departmentSchema);
