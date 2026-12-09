require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const uploadDir = path.join(__dirname, "..", "uploads");
const NAME_REGEX = /^[a-f0-9]{32}(\.(pdf|png|jpg|jpeg))?$/;

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    const records = mongoose.connection.collection("medicalrecords");

    let migrated = 0;
    let skipped = 0;

    // Only records still in the old format, so running this twice is safe
    for await (const record of records.find({ storedName: { $exists: false } })) {
      const storedName = path.basename(record.filePath || "");
      if (!NAME_REGEX.test(storedName)) {
        skipped += 1;
        continue;
      }

      let size = 0;
      try {
        size = (await fs.promises.stat(path.join(uploadDir, storedName))).size;
      } catch {
        // File already gone, keep the record anyway
      }

      await records.updateOne(
        { _id: record._id },
        { $set: { storedName, size }, $unset: { filePath: "" } }
      );
      migrated += 1;
    }

    console.log(`✅ Migrated ${migrated} record(s), skipped ${skipped}`);
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();