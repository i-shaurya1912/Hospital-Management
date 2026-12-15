const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true },
    password: { type: String, required: true },
    role: {
      type: String,
      enum: ["admin", "doctor", "patient"],
      default: "patient",
    },
    doctorProfile: { type: mongoose.Schema.Types.ObjectId, ref: "Doctor" },
    patientProfile: { type: mongoose.Schema.Types.ObjectId, ref: "Patient" },

    // A temporary password (set by an admin) must be replaced at the first login
    mustChangePassword: { type: Boolean, default: false },
    passwordChangedAt: { type: Date },

    // Every login token carries this number. Changing the password raises it,
    // and that ends all older sessions at once.
    tokenVersion: { type: Number, default: 0 },

    // Lockout after repeated wrong passwords
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date },
  },
  { timestamps: true }
);

userSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
});

userSchema.methods.comparePassword = function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model("User", userSchema);