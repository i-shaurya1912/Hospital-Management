const mongoose = require("mongoose");

const reportJobSchema = new mongoose.Schema(
  {
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: ["summary", "revenue", "appointments"], required: true },
    format: { type: String, enum: ["pdf"], default: "pdf" },
    status: { type: String, enum: ["queued", "processing", "completed", "failed"], default: "queued" },
    jobId: { type: String, index: true },
    fileKey: { type: String, default: null },
    fileName: { type: String, default: null },
    storage: { type: String, enum: ["local", "s3"], default: "local" },
    error: { type: String, maxlength: 500, default: null },
    completedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        delete ret.fileKey;
        delete ret.__v;
        return ret;
      },
    },
  }
);

reportJobSchema.index({ requestedBy: 1, createdAt: -1 });
reportJobSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model("ReportJob", reportJobSchema);
