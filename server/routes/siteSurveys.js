// งานสำรวจหน้างาน (ภาคผนวก ข คู่มือโครงการโซลาร์ภาคประชาชน) — ตอนนี้ใช้ได้เฉพาะเจ้าของระบบ
const express = require("express");
const { Readable } = require("stream");
const { query } = require("../db/pool");
const { requireAuth } = require("../middleware/auth");
const { requireOwner } = require("../lib/permissions");
const photoStore = require("../lib/photoStore");

const router = express.Router();
router.use(requireAuth, requireOwner);

// ช่องรูปตามภาคผนวก ข (ต้องตรงกับ web/src/lib/siteSurvey.ts)
const SLOTS = {
  inv: 2,
  box: 2,
  exl: 2,
  roof: 2,
  layoutPanel: 1,
  layoutMdb: 1,
  frame: 2,
  dc: 1,
  ac: 1,
  ladder: 1,
  water: 1,
  meter: 1,
};
const SETTINGS_KEY = "site_survey_settings";
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const MAX_SIG_CHARS = 200000;

const str = (v, max = 300) => (typeof v === "string" ? v.slice(0, max) : "");
const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

async function loadSettings() {
  const r = await query("SELECT value FROM app_settings WHERE key = $1", [SETTINGS_KEY]);
  const v = r.rows[0]?.value || {};
  return {
    utility: v.utility === "mea" ? "mea" : "pea",
    vendorNo: str(v.vendorNo, 60),
    engineers: Array.isArray(v.engineers) ? v.engineers : [],
  };
}

router.get("/settings", async (req, res) => {
  res.json({ ok: true, settings: await loadSettings() });
});

router.put("/settings", async (req, res) => {
  const s = req.body?.settings || {};
  const engineers = (Array.isArray(s.engineers) ? s.engineers : [])
    .slice(0, 30)
    .map((e) => ({ id: str(e?.id, 20) || Math.random().toString(36).slice(2, 10), name: str(e?.name, 100).trim(), license: str(e?.license, 60).trim() }))
    .filter((e) => e.name);
  const value = { utility: s.utility === "mea" ? "mea" : "pea", vendorNo: str(s.vendorNo, 60).trim(), engineers };
  await query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify(value)]
  );
  res.json({ ok: true, settings: value });
});

const LIST_SQL = `SELECT s.id, s.status, s.survey_id, s.data->>'customerName' AS customer_name, s.data->>'surveyDate' AS survey_date,
  s.updated_at, s.created_at, st.name AS created_by_name,
  (SELECT COALESCE(SUM(jsonb_array_length(v)), 0) FROM jsonb_each(s.photos) AS p(k, v) WHERE jsonb_typeof(v) = 'array')::int AS photo_count
  FROM site_surveys s LEFT JOIN staff st ON st.id = s.created_by`;

router.get("/", async (req, res) => {
  const r = await query(`${LIST_SQL} ORDER BY s.updated_at DESC LIMIT 200`);
  res.json({ ok: true, items: r.rows });
});

router.post("/", async (req, res) => {
  const surveyId = Number(req.body?.surveyId) || null;
  let data = { surveyDate: today(), utility: "pea", installType: "rooftop" };
  if (surveyId) {
    const c = (await query("SELECT * FROM surveys WHERE id = $1 AND deleted_at IS NULL", [surveyId])).rows[0];
    if (!c) return res.status(404).json({ ok: false, error: "ไม่พบลูกค้า" });
    data = {
      ...data,
      customerName: c.customer_name || "",
      phone: c.customer_phone || "",
      address: c.customer_address || "",
      gps: c.latitude && c.longitude ? `${Number(c.latitude).toFixed(6)}, ${Number(c.longitude).toFixed(6)}` : "",
      kwp: c.pp_kw ? String(c.pp_kw) : c.recommended_kwp ? String(c.recommended_kwp) : "",
    };
  } else {
    data.customerName = str(req.body?.customerName, 200).trim();
    if (!data.customerName) return res.status(400).json({ ok: false, error: "กรุณาเลือกลูกค้า หรือพิมพ์ชื่อลูกค้า" });
  }
  const r = await query("INSERT INTO site_surveys (survey_id, data, created_by) VALUES ($1, $2, $3) RETURNING id", [
    surveyId,
    JSON.stringify(data),
    req.staff.id,
  ]);
  res.status(201).json({ ok: true, id: r.rows[0].id });
});

async function findJob(id) {
  return (await query("SELECT * FROM site_surveys WHERE id = $1", [Number(id) || 0])).rows[0];
}

router.get("/photo", async (req, res) => {
  const p = String(req.query.p || "");
  if (!/^site-surveys\/\d+\/[\w.-]+$/.test(p)) return res.status(404).end();
  const f = await photoStore.read(p);
  if (!f) return res.status(404).end();
  res.set("Content-Type", f.type);
  res.set("Cache-Control", "private, max-age=31536000, immutable");
  if (Buffer.isBuffer(f.body)) return res.send(f.body);
  Readable.fromWeb(f.body).pipe(res);
});

router.get("/:id", async (req, res) => {
  const job = await findJob(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "ไม่พบงานสำรวจ" });
  res.json({ ok: true, job, settings: await loadSettings() });
});

// แบบฟอร์ม: เก็บเฉพาะข้อความสั้นๆ / ลายเซ็น: รูป PNG (data URL)
function cleanData(d) {
  const out = {};
  for (const [k, v] of Object.entries(d && typeof d === "object" ? d : {}).slice(0, 80)) {
    if (!/^\w{1,30}$/.test(k)) continue;
    if (typeof v === "string") out[k] = v.slice(0, 1000);
    else if (typeof v === "boolean" || typeof v === "number") out[k] = v;
  }
  return out;
}
function cleanSig(s) {
  const out = {};
  for (const role of ["owner", "engineer"]) {
    const x = s?.[role];
    if (!x || typeof x.img !== "string" || !x.img.startsWith("data:image/png;base64,") || x.img.length > MAX_SIG_CHARS) continue;
    out[role] = { img: x.img, name: str(x.name, 100), license: str(x.license, 60), at: str(x.at, 40) || new Date().toISOString() };
  }
  return out;
}

router.put("/:id", async (req, res) => {
  const job = await findJob(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "ไม่พบงานสำรวจ" });
  const data = cleanData(req.body?.data);
  const sig = cleanSig(req.body?.sig);
  const status = req.body?.status === "done" ? "done" : "draft";
  const r = await query("UPDATE site_surveys SET data = $2, sig = $3, status = $4, updated_at = now() WHERE id = $1 RETURNING *", [
    job.id,
    JSON.stringify(data),
    JSON.stringify(sig),
    status,
  ]);
  res.json({ ok: true, job: r.rows[0] });
});

router.delete("/:id", async (req, res) => {
  const job = await findJob(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "ไม่พบงานสำรวจ" });
  await query("DELETE FROM site_surveys WHERE id = $1", [job.id]);
  for (const list of Object.values(job.photos || {})) for (const p of Array.isArray(list) ? list : []) if (p?.path) await photoStore.remove(p.path);
  res.json({ ok: true });
});

// อัปโหลดรูป 1 ช่อง (รูปประทับเวลาแล้วจากมือถือ) — ส่งเป็นไฟล์ JPEG ตรงๆ ข้อมูลประกอบอยู่ใน query
router.post("/:id/photos", express.raw({ type: ["image/jpeg", "image/png"], limit: MAX_PHOTO_BYTES }), async (req, res) => {
  const job = await findJob(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "ไม่พบงานสำรวจ" });
  const slot = String(req.query.slot || "");
  const idx = Number(req.query.idx);
  if (!(slot in SLOTS) || !Number.isInteger(idx) || idx < 0 || idx >= SLOTS[slot]) return res.status(400).json({ ok: false, error: "ช่องรูปไม่ถูกต้อง" });
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) return res.status(400).json({ ok: false, error: "ไม่ได้รับรูป" });
  const type = req.headers["content-type"] === "image/png" ? "image/png" : "image/jpeg";
  const path = await photoStore.save(`site-surveys/${job.id}/${slot}-${idx}.${type === "image/png" ? "png" : "jpg"}`, req.body, type);
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
  const entry = { path, at: str(req.query.at, 40) || new Date().toISOString(), lat: num(req.query.lat), lng: num(req.query.lng), by: req.staff.name };
  // อ่านค่าล่าสุดแล้วแก้เฉพาะช่องนี้ (กันรูปช่องอื่นที่อัปโหลดพร้อมกันหาย)
  const r = await query(
    `UPDATE site_surveys SET photos = jsonb_set(
       CASE WHEN jsonb_typeof(photos->$2) = 'array' THEN photos ELSE jsonb_set(photos, ARRAY[$2], $5::jsonb) END,
       ARRAY[$2, $3::text], $4::jsonb, true), updated_at = now()
     WHERE id = $1 RETURNING photos`,
    [job.id, slot, String(idx), JSON.stringify(entry), JSON.stringify(Array(SLOTS[slot]).fill(null))]
  );
  const old = Array.isArray(job.photos?.[slot]) ? job.photos[slot][idx] : null;
  if (old?.path && old.path !== path) await photoStore.remove(old.path);
  res.json({ ok: true, photos: r.rows[0].photos });
});

router.delete("/:id/photos", async (req, res) => {
  const job = await findJob(req.params.id);
  if (!job) return res.status(404).json({ ok: false, error: "ไม่พบงานสำรวจ" });
  const slot = String(req.query.slot || "");
  const idx = Number(req.query.idx);
  const old = Array.isArray(job.photos?.[slot]) ? job.photos[slot][idx] : null;
  if (!old) return res.json({ ok: true, photos: job.photos });
  const r = await query("UPDATE site_surveys SET photos = jsonb_set(photos, ARRAY[$2, $3::text], 'null'::jsonb), updated_at = now() WHERE id = $1 RETURNING photos", [
    job.id,
    slot,
    String(idx),
  ]);
  if (old.path) await photoStore.remove(old.path);
  res.json({ ok: true, photos: r.rows[0].photos });
});

module.exports = router;
