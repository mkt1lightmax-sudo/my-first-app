// ใส่การตั้งค่าใบเสนอราคาตั้งต้น จากไฟล์ JSON ของระบบเดิม (ไฟล์อยู่นอก repo — ห้าม commit ราคา)
// ใช้: node server/db/seedQuoteSettings.js "/path/to/default-settings.json" [--force]
// ไม่ทับของเดิม ถ้ามีการตั้งค่าอยู่แล้ว (เว้นแต่ใส่ --force)
require("dotenv").config();
const fs = require("fs");
const quoteSettings = require("../lib/quoteSettings");

(async () => {
  const file = process.argv[2];
  if (!file) throw new Error("ระบุไฟล์ JSON");
  const { settings } = await quoteSettings.load();
  if (settings && !process.argv.includes("--force")) {
    console.log("มีการตั้งค่าอยู่แล้ว — ไม่ทับ (ใส่ --force ถ้าต้องการ)");
    process.exit(0);
  }
  const src = JSON.parse(fs.readFileSync(file, "utf8"));
  const out = await quoteSettings.save(src);
  const s = out.settings;
  console.log(`บันทึกแล้ว: สาขา ${s.branches.length}, แพ็กเกจ ${s.packages.length}, อุปกรณ์เสริม ${s.catalog.length}, หมายเหตุ ${s.notes.length} บรรทัด`);
  process.exit(0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
