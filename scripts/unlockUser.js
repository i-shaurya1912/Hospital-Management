require("dotenv").config();
const mongoose = require("mongoose");

(async () => {
  const email = (process.argv[2] || "").trim().toLowerCase();
  if (!email) {
    console.error("Usage: node scripts/unlockUser.js user@example.com");
    process.exit(1);
  }

  try {
    await mongoose.connect(process.env.MONGO_URI);
    const result = await mongoose.connection
      .collection("users")
      .updateOne({ email }, { $set: { failedLoginAttempts: 0 }, $unset: { lockUntil: "" } });

    console.log(result.matchedCount ? `✅ Unlocked ${email}` : `No user found with email ${email}`);
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();