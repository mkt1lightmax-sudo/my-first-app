// รูปหน้างาน: โฟลเดอร์แยกตามลูกค้า ถ่ายด้วยกล้องในแอป
// ช่าง (ผู้สำรวจ/ช่างติดตั้ง) เห็นทุกโฟลเดอร์ ถ่ายและดูได้ — ลบได้เฉพาะเจ้าของ
const express = require("express");
const { Readable } = require("stream");
const { query } = require("../db/pool");
const { requireAuth } = require("../middleware/auth");
const { requirePermission, requireOwner } = require("../lib/permissions");
const photoStore = require("../lib/photoStore");

const router = express.Router();
router.use(requireAuth, requirePermission("photos.use"));

const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
// ยังไม่ต่อ Blob = รูปอยู่ในฐานข้อมูล ให้ลองได้จำนวนจำกัด กันฐานข้อมูลเต็ม
const MAX_DB_PHOTOS = 100;

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const toId = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : 0);
const coord = (v, max) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) && Math.abs(n) <= max ? n : null;
};
const notFound = (res) => res.status(404).json({ ok: false, error: "ไม่พบโฟลเดอร์" });
const findFolder = async (id) => (await query("SELECT * FROM photo_folders WHERE id = $1", [toId(id)])).rows[0];
const PHOTO_COLS = "id, taken_at, lat, lng, bytes, kind";
const KINDS = ["survey", "installed", "checkin"]; // ตรงกับ PHOTO_KINDS ใน web/src/lib/photoFolders.ts

router.get("/", async (req, res) => {
  const r = await query(
    `SELECT f.id, f.name, f.updated_at, (SELECT count(*) FROM folder_photos p WHERE p.folder_id = f.id)::int AS photo_count
     FROM photo_folders f ORDER BY f.updated_at DESC LIMIT 300`
  );
  res.json({ ok: true, items: r.rows });
});

// ลูกค้าคนเดิมมีโฟลเดอร์แล้ว = เปิดโฟลเดอร์เดิม
router.post("/", async (req, res) => {
  const surveyId = toId(req.body?.surveyId) || null;
  let name = str(req.body?.name, 200);
  let address = "";
  if (surveyId) {
    const c = (await query("SELECT customer_name, customer_address FROM surveys WHERE id = $1 AND deleted_at IS NULL", [surveyId])).rows[0];
    if (!c) return res.status(404).json({ ok: false, error: "ไม่พบลูกค้า" });
    name = c.customer_name || "ไม่มีชื่อ";
    address = str(c.customer_address || "", 300);
  }
  if (!name) return res.status(400).json({ ok: false, error: "กรุณาพิมพ์ชื่อโฟลเดอร์" });
  const r = await query(
    `INSERT INTO photo_folders (survey_id, name, address, created_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (survey_id) DO UPDATE SET survey_id = EXCLUDED.survey_id RETURNING id`,
    [surveyId, name, address, req.staff.id]
  );
  res.status(201).json({ ok: true, id: r.rows[0].id });
});

router.get("/photo/:photoId", async (req, res) => {
  const p = (await query("SELECT path FROM folder_photos WHERE id = $1", [toId(req.params.photoId)])).rows[0];
  const f = p && (await photoStore.read(p.path));
  if (!f) return res.status(404).end();
  res.set("Content-Type", f.type);
  res.set("Cache-Control", "private, max-age=31536000, immutable");
  if (Buffer.isBuffer(f.body)) return res.send(f.body);
  Readable.fromWeb(f.body).on("error", () => res.destroy()).pipe(res);
});

router.delete("/photo/:photoId", requireOwner, async (req, res) => {
  const p = (await query("DELETE FROM folder_photos WHERE id = $1 RETURNING path", [toId(req.params.photoId)])).rows[0];
  if (p) await photoStore.remove(p.path);
  res.json({ ok: true });
});

router.get("/:id", async (req, res) => {
  const folder = await findFolder(req.params.id);
  if (!folder) return notFound(res);
  const r = await query(`SELECT ${PHOTO_COLS} FROM folder_photos WHERE folder_id = $1 ORDER BY taken_at DESC, id DESC`, [folder.id]);
  res.json({ ok: true, folder, photos: r.rows });
});

router.put("/:id", async (req, res) => {
  const folder = await findFolder(req.params.id);
  if (!folder) return notFound(res);
  const name = str(req.body?.name, 200);
  if (!name) return res.status(400).json({ ok: false, error: "กรุณาพิมพ์ชื่อโฟลเดอร์" });
  const r = await query("UPDATE photo_folders SET name = $2, address = $3, updated_at = now() WHERE id = $1 RETURNING *", [folder.id, name, str(req.body?.address, 300)]);
  res.json({ ok: true, folder: r.rows[0] });
});

router.delete("/:id", requireOwner, async (req, res) => {
  const folder = await findFolder(req.params.id);
  if (!folder) return notFound(res);
  const photos = (await query("DELETE FROM folder_photos WHERE folder_id = $1 RETURNING path", [folder.id])).rows;
  await query("DELETE FROM photo_folders WHERE id = $1", [folder.id]);
  for (const p of photos) await photoStore.remove(p.path);
  res.json({ ok: true });
});

// รูป 1 ใบ (ประทับเวลาแล้วจากมือถือ) — key กันรูปซ้ำเวลาเน็ตหลุดแล้วส่งใหม่
router.post("/:id/photos", express.raw({ type: "image/jpeg", limit: MAX_PHOTO_BYTES }), async (req, res) => {
  const folder = await findFolder(req.params.id);
  if (!folder) return notFound(res);
  const key = String(req.query.key || "");
  if (!/^[\w-]{8,60}$/.test(key)) return res.status(400).json({ ok: false, error: "ข้อมูลรูปไม่ถูกต้อง" });
  if (!Buffer.isBuffer(req.body) || req.body.length < 100 || req.body[0] !== 0xff || req.body[1] !== 0xd8)
    return res.status(400).json({ ok: false, error: "ไม่ได้รับรูป" });
  const existing = async () => (await query(`SELECT ${PHOTO_COLS} FROM folder_photos WHERE client_key = $1 AND folder_id = $2`, [key, folder.id])).rows[0];
  const had = await existing();
  if (had) return res.json({ ok: true, photo: had });
  if (!photoStore.useBlob()) {
    const n = (await query("SELECT count(*)::int AS n FROM site_survey_files")).rows[0].n;
    if (n >= MAX_DB_PHOTOS) return res.status(409).json({ ok: false, error: "ที่เก็บรูปชั่วคราวเต็มแล้ว ต้องเปิด Vercel Blob ก่อน" });
  }
  const at = new Date(String(req.query.at || ""));
  const takenAt = Number.isNaN(at.getTime()) ? new Date() : at;
  const path = await photoStore.save(`photo-folders/${folder.id}/${takenAt.getTime()}.jpg`, req.body, "image/jpeg");
  const r = await query(
    `INSERT INTO folder_photos (folder_id, client_key, path, bytes, taken_at, lat, lng, created_by, kind)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (client_key) DO NOTHING RETURNING ${PHOTO_COLS}`,
    [folder.id, key, path, req.body.length, takenAt.toISOString(), coord(req.query.lat, 90), coord(req.query.lng, 180), req.staff.id, KINDS.includes(req.query.kind) ? req.query.kind : null]
  );
  if (!r.rows[0]) await photoStore.remove(path);
  await query("UPDATE photo_folders SET updated_at = now() WHERE id = $1", [folder.id]);
  res.status(201).json({ ok: true, photo: r.rows[0] || (await existing()) });
});

module.exports = router;
