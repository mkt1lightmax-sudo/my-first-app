// ใบเสนอราคา — รอบที่ 1: การตั้งค่า (ราคา แพ็กเกจ เงื่อนไข) + สาขาของพนักงาน
// รอบถัดไปจะเพิ่ม สร้าง/แก้ใบ, PDF, ลายเซ็น, รายการ
const express = require("express");
const { query } = require("../db/pool");
const { requireAuth } = require("../middleware/auth");
const { can, requireOwner } = require("../lib/permissions");
const quoteSettings = require("../lib/quoteSettings");

const router = express.Router();

// อ่านการตั้งค่า — คนที่ออกใบได้ต้องเห็นราคา/แพ็กเกจ; เซลเห็นเฉพาะแพ็กเกจที่ตั้งราคาแล้ว
router.get("/settings", requireAuth, async (req, res) => {
  if (!can(req.staff, "quotes.view")) return res.status(403).json({ ok: false, error: "คุณไม่มีสิทธิ์ทำรายการนี้" });
  const { settings, updatedAt } = await quoteSettings.load();
  if (settings && !can(req.staff, "quotes.editPrice")) {
    settings.packages = settings.packages.filter((p) => p.price > 0);
  }
  res.json({ ok: true, settings, updatedAt });
});

// บันทึกการตั้งค่า — เจ้าของเท่านั้น
router.put("/settings", requireAuth, requireOwner, async (req, res) => {
  try {
    const out = await quoteSettings.save(req.body?.settings);
    res.json({ ok: true, ...out });
  } catch (err) {
    if (err instanceof quoteSettings.SettingsError) return res.status(400).json({ ok: false, error: err.message });
    throw err;
  }
});

// สาขาของพนักงาน (เซลออกใบได้เฉพาะสาขาตัวเอง) — เจ้าของตั้ง
router.get("/staff-branches", requireAuth, requireOwner, async (req, res) => {
  const r = await query(
    "SELECT id, name, role, is_owner, quote_branch FROM staff ORDER BY is_owner DESC, role, name"
  );
  res.json({ ok: true, staff: r.rows });
});

router.put("/staff-branches/:id", requireAuth, requireOwner, async (req, res) => {
  const code = req.body?.branch ? String(req.body.branch) : null;
  if (code !== null) {
    const { settings } = await quoteSettings.load();
    if (!settings?.branches?.some((b) => b.code === code)) return res.status(400).json({ ok: false, error: "ไม่พบสาขานี้" });
  }
  const r = await query("UPDATE staff SET quote_branch = $2 WHERE id = $1 RETURNING id, quote_branch", [req.params.id, code]);
  if (!r.rows[0]) return res.status(404).json({ ok: false, error: "ไม่พบพนักงาน" });
  res.json({ ok: true, staff: r.rows[0] });
});

module.exports = router;
