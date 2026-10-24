require("dotenv").config();
const mongoose = require("mongoose");

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    const result = await mongoose.connection
      .collection("bills")
      .deleteMany({ "items.description": { $regex: "^TEST " } });
    console.log(`Deleted ${result.deletedCount} test bill(s)`);
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();