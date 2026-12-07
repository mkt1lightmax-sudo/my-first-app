const { query } = require("../db/pool");

// รหัสลูกค้าถัดไปของเดือนนี้: LM-ปีพ.ศ.2หลัก+เดือน-ลำดับ เช่น LM-6911-004
async function nextCustomerCode() {
  const now = new Date();
  const y = Number(now.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok", year: "numeric" })) + 543;
  const m = now.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok", month: "2-digit" });
  const prefix = `LM-${String(y).slice(-2)}${m}`;
  const r = await query(
    "SELECT COALESCE(MAX(split_part(customer_code, '-', 3)::int), 0) AS n FROM surveys WHERE customer_code LIKE $1",
    [`${prefix}-%`]
  );
  return `${prefix}-${String(r.rows[0].n + 1).padStart(3, "0")}`;
}

module.exports = { nextCustomerCode };
