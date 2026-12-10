// สติกเกอร์ร้าน (รูปมาสคอต) — ทีมแตะส่งในแชท Facebook / Instagram ได้ (ส่งเป็นรูปภาพ)
// รูปเก็บใน shop_stickers (ฐานข้อมูล) — เปิดดูผ่าน /api/chat/media/<token> เหมือนรูปที่เราส่ง
const express = require("express");
const crypto = require("crypto");
const { query } = require("../db/pool");
const { requireAuth } = require("../middleware/auth");
const { requirePermission, requireOwner } = require("../lib/permissions");

const router = express.Router();
const MAX_BYTES = 1024 * 1024; // หน้าเว็บย่อรูปก่อนส่งแล้ว
const rowOut = (r) => ({ id: r.id, label: r.label, url: `/api/chat/media/${r.token}` });

router.get("/", requireAuth, requirePermission("chat.view"), async (req, res) => {
  const r = await query("SELECT id, label, token FROM shop_stickers WHERE is_active ORDER BY sort_order, id");
  res.json({ ok: true, stickers: r.rows.map(rowOut) });
});

// เพิ่มรูป — body: { data: "<base64>", contentType: "image/png" | "image/jpeg", label }
router.post("/", requireAuth, requireOwner, async (req, res) => {
  const contentType = req.body?.contentType;
  if (contentType !== "image/png" && contentType !== "image/jpeg") {
    return res.status(400).json({ ok: false, error: "รองรับเฉพาะรูป PNG หรือ JPG" });
  }
  const bytes = Buffer.from(String(req.body?.data || ""), "base64");
  if (!bytes.length) return res.status(400).json({ ok: false, error: "ไม่พบรูป" });
  if (bytes.length > MAX_BYTES) return res.status(400).json({ ok: false, error: "รูปใหญ่เกิน 1MB" });
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const isPng = bytes.subarray(0, 4).toString("hex") === "89504e47";
  if ((contentType === "image/jpeg" && !isJpeg) || (contentType === "image/png" && !isPng)) {
    return res.status(400).json({ ok: false, error: "ไฟล์ไม่ใช่รูปที่ถูกต้อง" });
  }
  const label = String(req.body?.label || "").trim().slice(0, 60);
  const r = await query(
    `INSERT INTO shop_stickers (token, label, content_type, bytes, size, sort_order, created_by)
     VALUES ($1, $2, $3, $4, $5, COALESCE((SELECT MAX(sort_order) + 1 FROM shop_stickers WHERE is_active), 0), $6)
     RETURNING id, label, token`,
    [crypto.randomBytes(24).toString("hex"), label, contentType, bytes, bytes.length, req.staff.id]
  );
  res.json({ ok: true, sticker: rowOut(r.rows[0]) });
});

// เรียงลำดับใหม่ — body: { ids: [3, 1, 2] }
router.post("/order", requireAuth, requireOwner, async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : [];
  if (!ids.length) return res.status(400).json({ ok: false, error: "ไม่มีรายการ" });
  await query(
    "UPDATE shop_stickers s SET sort_order = o.ord FROM unnest($1::int[]) WITH ORDINALITY AS o(id, ord) WHERE s.id = o.id",
    [ids]
  );
  res.json({ ok: true });
});

// ลบ (ซ่อน) — แชทเก่าที่เคยส่งรูปนี้ยังเห็นรูปอยู่
router.delete("/:id", requireAuth, requireOwner, async (req, res) => {
  const r = await query("UPDATE shop_stickers SET is_active = FALSE WHERE id = $1 AND is_active RETURNING id", [Number(req.params.id)]);
  if (!r.rowCount) return res.status(404).json({ ok: false, error: "ไม่พบสติกเกอร์" });
  res.json({ ok: true });
});

module.exports = router;
