// รูปหน้างาน: โฟลเดอร์แยกตามลูกค้า ถ่ายด้วยกล้องในแอป
// แอดมิน / ผู้ช่วยแอดมิน / ช่าง (ผู้สำรวจ, ช่างติดตั้ง) เห็นทุกโฟลเดอร์ ถ่ายและดูได้ — ลบได้เฉพาะเจ้าของ
// คนอื่นที่มีชื่อในนัด (เช่น เซล) ใช้ได้เฉพาะโฟลเดอร์ของนัดนั้น
const express = require("express");
const { Readable } = require("stream");
const { query } = require("../db/pool");
const { requireAuth } = require("../middleware/auth");
const { can, requirePermission, requireOwner } = require("../lib/permissions");
const photoStore = require("../lib/photoStore");
const { SPOTS, MY_JOB, myIds } = require("../lib/photoSpots");

const router = express.Router();
router.use(requireAuth);
const seeAll = requirePermission("photos.use");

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
// โฟลเดอร์ที่คนนี้เปิดได้ — ไม่มีสิทธิ์ = เหมือนไม่มีโฟลเดอร์
async function findFolder(id, staff) {
  const f = (await query("SELECT * FROM photo_folders WHERE id = $1", [toId(id)])).rows[0];
  if (!f || can(staff, "photos.use")) return f;
  const mine = await query(`SELECT 1 FROM appointments a WHERE ${MY_JOB} AND (a.id = $2 OR a.survey_id = $3) LIMIT 1`, [myIds(staff), f.appointment_id, f.survey_id]);
  return mine.rows[0] ? f : undefined;
}
const PHOTO_COLS = "id, taken_at, lat, lng, bytes, kind, spot, (SELECT s.name FROM staff s WHERE s.id = created_by) AS by_name";
const KINDS = ["survey", "installed", "checkin"]; // ตรงกับ PHOTO_KINDS ใน web/src/lib/photoFolders.ts

router.get("/", seeAll, async (req, res) => {
  const r = await query(
    `SELECT f.id, f.name, f.updated_at, (SELECT count(*) FROM folder_photos p WHERE p.folder_id = f.id)::int AS photo_count
     FROM photo_folders f ORDER BY f.updated_at DESC LIMIT 300`
  );
  res.json({ ok: true, items: r.rows });
});

// ลูกค้าคนเดิมมีโฟลเดอร์แล้ว = เปิดโฟลเดอร์เดิม
router.post("/", seeAll, async (req, res) => {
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

// กด "ถ่ายรูป" ในนัด: เปิดโฟลเดอร์ของนัด/ลูกค้านั้น ถ้ายังไม่มีก็สร้างให้
router.post("/for-appointment/:appointmentId", async (req, res) => {
  const a = (
    await query(
      `SELECT a.id, a.survey_id, a.customer_name, COALESCE(NULLIF(trim(a.customer_address), ''), s.customer_address, '') AS address, ${MY_JOB} AS mine
       FROM appointments a LEFT JOIN surveys s ON s.id = a.survey_id WHERE a.id = $2`,
      [myIds(req.staff), toId(req.params.appointmentId)]
    )
  ).rows[0];
  if (!a) return res.status(404).json({ ok: false, error: "ไม่พบนัดหมาย" });
  if (!a.mine && !can(req.staff, "photos.use")) return res.status(403).json({ ok: false, error: "ถ่ายรูปได้เฉพาะแอดมิน ช่าง หรือคนที่มีชื่อในนัดนี้" });
  const had = (
    await query("SELECT id, survey_id FROM photo_folders WHERE appointment_id = $1 OR survey_id = $2 ORDER BY (appointment_id = $1) IS TRUE DESC LIMIT 1", [a.id, a.survey_id])
  ).rows[0];
  if (had) {
    // นัดเพิ่งผูกกับลูกค้าทีหลัง → ให้โฟลเดอร์เดิมเป็นของลูกค้าคนนั้นด้วย
    if (!had.survey_id && a.survey_id)
      await query("UPDATE photo_folders SET survey_id = $2 WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM photo_folders WHERE survey_id = $2)", [had.id, a.survey_id]);
    return res.json({ ok: true, id: had.id });
  }
  const key = a.survey_id ? "survey_id" : "appointment_id";
  const r = await query(
    `INSERT INTO photo_folders (${key}, name, address, created_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (${key}) DO UPDATE SET ${key} = EXCLUDED.${key} RETURNING id`,
    [a.survey_id || a.id, str(a.customer_name, 200) || "ไม่มีชื่อ", str(a.address, 300), req.staff.id]
  );
  res.status(201).json({ ok: true, id: r.rows[0].id });
});

router.get("/photo/:photoId", async (req, res) => {
  const p = (await query("SELECT path, folder_id FROM folder_photos WHERE id = $1", [toId(req.params.photoId)])).rows[0];
  const f = p && (await findFolder(p.folder_id, req.staff)) && (await photoStore.read(p.path));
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
  const folder = await findFolder(req.params.id, req.staff);
  if (!folder) return notFound(res);
  const r = await query(`SELECT ${PHOTO_COLS} FROM folder_photos WHERE folder_id = $1 ORDER BY taken_at DESC, id DESC`, [folder.id]);
  res.json({ ok: true, folder, photos: r.rows });
});

router.put("/:id", async (req, res) => {
  const folder = await findFolder(req.params.id, req.staff);
  if (!folder) return notFound(res);
  const name = str(req.body?.name, 200);
  if (!name) return res.status(400).json({ ok: false, error: "กรุณาพิมพ์ชื่อโฟลเดอร์" });
  const r = await query("UPDATE photo_folders SET name = $2, address = $3, updated_at = now() WHERE id = $1 RETURNING *", [folder.id, name, str(req.body?.address, 300)]);
  res.json({ ok: true, folder: r.rows[0] });
});

// จุดที่หน้างานไม่มี (เช่น ไม่มีบันได) — body: { spot, na }
router.put("/:id/spots", async (req, res) => {
  const folder = await findFolder(req.params.id, req.staff);
  if (!folder) return notFound(res);
  const spot = String(req.body?.spot || "");
  if (!SPOTS.includes(spot)) return res.status(400).json({ ok: false, error: "จุดถ่ายรูปไม่ถูกต้อง" });
  const r = await query(
    `UPDATE photo_folders SET spots_na = array_remove(spots_na, $2::text) || CASE WHEN $3::boolean THEN ARRAY[$2::text] ELSE '{}'::text[] END WHERE id = $1 RETURNING spots_na`,
    [folder.id, spot, Boolean(req.body?.na)]
  );
  res.json({ ok: true, spots_na: r.rows[0].spots_na });
});

router.delete("/:id", requireOwner, async (req, res) => {
  const folder = await findFolder(req.params.id, req.staff);
  if (!folder) return notFound(res);
  const photos = (await query("DELETE FROM folder_photos WHERE folder_id = $1 RETURNING path", [folder.id])).rows;
  await query("DELETE FROM photo_folders WHERE id = $1", [folder.id]);
  for (const p of photos) await photoStore.remove(p.path);
  res.json({ ok: true });
});

// รูป 1 ใบ (ประทับเวลาแล้วจากมือถือ — ยกเว้นมี spot = รูปสะอาดของรายการ 16 จุด) — key กันรูปซ้ำเวลาเน็ตหลุดแล้วส่งใหม่
router.post("/:id/photos", express.raw({ type: "image/jpeg", limit: MAX_PHOTO_BYTES }), async (req, res) => {
  const folder = await findFolder(req.params.id, req.staff);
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
    `INSERT INTO folder_photos (folder_id, client_key, path, bytes, taken_at, lat, lng, created_by, kind, spot)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (client_key) DO NOTHING RETURNING ${PHOTO_COLS}`,
    [folder.id, key, path, req.body.length, takenAt.toISOString(), coord(req.query.lat, 90), coord(req.query.lng, 180), req.staff.id, KINDS.includes(req.query.kind) ? req.query.kind : null, SPOTS.includes(req.query.spot) ? req.query.spot : null]
  );
  if (!r.rows[0]) await photoStore.remove(path);
  await query("UPDATE photo_folders SET updated_at = now() WHERE id = $1", [folder.id]);
  res.status(201).json({ ok: true, photo: r.rows[0] || (await existing()) });
});

module.exports = router;
