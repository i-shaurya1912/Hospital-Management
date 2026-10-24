require("dotenv").config();
const mongoose = require("mongoose");

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    const bills = mongoose.connection.collection("bills");

    let updated = 0;
    // Only bills still in the old format (no payments list), so it is safe to run twice
    for await (const bill of bills.find({ payments: { $exists: false } })) {
      const wasPaid = bill.status === "paid";
      const fix = wasPaid
        ? {
            amountPaid: bill.totalAmount,
            status: "paid",
            payments: [
              {
                amount: bill.totalAmount,
                method: bill.paymentMethod || "cash",
                paidAt: bill.updatedAt || bill.createdAt || new Date(),
              },
            ],
          }
        : { amountPaid: 0, status: "unpaid", payments: [] };

      await bills.updateOne({ _id: bill._id }, { $set: fix });
      updated += 1;
    }

    console.log(`✅ Migrated ${updated} bill(s)`);
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();