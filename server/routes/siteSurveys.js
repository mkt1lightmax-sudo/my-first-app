// งานสำรวจหน้างาน (ภาคผนวก ข คู่มือโครงการโซลาร์ภาคประชาชน) 
// แอดมิน / ผู้ช่วยแอดมิน / ช่าง ใช้ได้ทุกใบ คนอื่นที่มีชื่อในนัดใช้ได้เฉพาะใบของนัดนั้น — ลบใบ ลบรูป และตั้งค่า: เจ้าของเท่านั้น
const express = require("express");
const { Readable } = require("stream");
const { query } = require("../db/pool");
const { requireAuth } = require("../middleware/auth");
const { can, requirePermission, requireOwner } = require("../lib/permissions");
const photoStore = require("../lib/photoStore");
const quoteSettings = require("../lib/quoteSettings");
const { bangkokDate } = require("../lib/surveySlots");
const { SLOTS, slotsMissing, MY_JOB, myIds } = require("../lib/photoSpots");

const router = express.Router();
router.use(requireAuth);
const seeAll = requirePermission("photos.use");

const SETTINGS_KEY = "site_survey_settings";
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const MAX_SIG_CHARS = 200000;

const str = (v, max = 300) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const photoEntry = (req, path) => ({ path, at: str(req.query.at, 40) || new Date().toISOString(), lat: num(req.query.lat), lng: num(req.query.lng), by: req.staff.name });
const today = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);

const companyOf = (c) => ({ name: str(c?.name, 200).trim(), phone: str(c?.phone, 60).trim(), address: str(c?.address, 300).trim() });
async function loadSettings() {
  const r = await query("SELECT value FROM app_settings WHERE key = $1", [SETTINGS_KEY]);
  const v = r.rows[0]?.value || {};
  return {
    utility: v.utility === "mea" ? "mea" : "pea",
    vendorNo: str(v.vendorNo, 60),
    engineers: Array.isArray(v.engineers) ? v.engineers : [],
    company: companyOf(v.company), // ชื่อ/ที่อยู่บริษัทบนฟอร์ม (ว่าง = ใช้ของใบเสนอราคา)
  };
}

router.get("/settings", seeAll, async (req, res) => {
  res.json({ ok: true, settings: await loadSettings() });
});

router.put("/settings", requireOwner, async (req, res) => {
  const s = req.body?.settings || {};
  const engineers = (Array.isArray(s.engineers) ? s.engineers : [])
    .slice(0, 30)
    .map((e) => ({ id: str(e?.id, 20) || Math.random().toString(36).slice(2, 10), name: str(e?.name, 100).trim(), license: str(e?.license, 60).trim() }))
    .filter((e) => e.name);
  const value = { utility: s.utility === "mea" ? "mea" : "pea", vendorNo: str(s.vendorNo, 60).trim(), engineers, company: companyOf(s.company) };
  await query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [SETTINGS_KEY, JSON.stringify(value)]
  );
  res.json({ ok: true, settings: value });
});

const LIST_SQL = `SELECT s.id, s.status, s.survey_id, s.data->>'customerName' AS customer_name, s.data->>'surveyDate' AS survey_date,
  s.updated_at, s.created_at, st.name AS created_by_name,
  (SELECT COUNT(*) FROM jsonb_path_query(s.photos, '$.*[*].path'))::int AS photo_count
  FROM site_surveys s LEFT JOIN staff st ON st.id = s.created_by`;

router.get("/", seeAll, async (req, res) => {
  const r = await query(`${LIST_SQL} ORDER BY s.updated_at DESC LIMIT 200`);
  res.json({ ok: true, items: r.rows });
});

router.post("/", seeAll, async (req, res) => {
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

const jobId = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : 0);
// ใบที่คนนี้เปิดได้ — ไม่มีสิทธิ์ = เหมือนไม่มีใบนี้
async function findJob(id, staff) {
  const job = (await query("SELECT * FROM site_surveys WHERE id = $1", [jobId(id)])).rows[0];
  if (!job || can(staff, "photos.use")) return job;
  const mine = await query(`SELECT 1 FROM appointments a WHERE ${MY_JOB} AND a.id = $2`, [myIds(staff), job.appointment_id]);
  return mine.rows[0] ? job : undefined;
}

// นัดสำรวจที่คนนี้เปิดแบบฟอร์มได้ + ใบที่มีอยู่แล้ว
async function findAppointment(id, staff) {
  const a = (
    await query(
      `SELECT a.id, a.type, a.survey_id, a.customer_name, a.scheduled_start,
              COALESCE(NULLIF(a.customer_phone, ''), s.customer_phone, '') AS phone,
              COALESCE(NULLIF(trim(a.customer_address), ''), s.customer_address, '') AS address,
              COALESCE(s.latitude, a.latitude) AS lat, COALESCE(s.longitude, a.longitude) AS lng,
              COALESCE(s.pp_kw::text, s.recommended_kwp::text, '') AS kwp, ${MY_JOB} AS mine
       FROM appointments a LEFT JOIN surveys s ON s.id = a.survey_id WHERE a.id = $2`,
      [myIds(staff), jobId(id)]
    )
  ).rows[0];
  if (!a || a.type !== "site_survey") return { status: 404, error: "ไม่พบนัดสำรวจ" };
  if (!a.mine && !can(staff, "photos.use")) return { status: 403, error: "ใช้ได้เฉพาะแอดมิน ช่าง หรือคนที่มีชื่อในนัดนี้" };
  return { a };
}

// ใบภาคผนวก ข ของนัดนี้ — ยังไม่มีก็สร้างโดยดึงข้อมูลจากนัด/ลูกค้า
async function ensureJob(a, staff) {
  const find = async () => (await query("SELECT * FROM site_surveys WHERE appointment_id = $1", [a.id])).rows[0];
  const had = await find();
  if (had) return had;
  // เคยเปิดใบให้ลูกค้าคนนี้ไว้ก่อน (ไม่ได้มาจากนัด) → ใช้ใบเดิม
  if (a.survey_id) {
    const old = await query(
      `UPDATE site_surveys SET appointment_id = $1 WHERE id = (SELECT id FROM site_surveys WHERE survey_id = $2 AND appointment_id IS NULL ORDER BY updated_at DESC LIMIT 1)
       AND appointment_id IS NULL RETURNING *`,
      [a.id, a.survey_id]
    );
    if (old.rows[0]) return old.rows[0];
  }
  const data = {
    surveyDate: bangkokDate(a.scheduled_start),
    utility: "pea",
    installType: "rooftop",
    customerName: a.customer_name || "",
    phone: a.phone,
    address: a.address,
    gps: a.lat && a.lng ? `${Number(a.lat).toFixed(6)}, ${Number(a.lng).toFixed(6)}` : "",
    kwp: a.kwp ? String(Number(a.kwp)) : "",
  };
  await query("INSERT INTO site_surveys (survey_id, appointment_id, data, created_by) VALUES ($1, $2, $3, $4) ON CONFLICT (appointment_id) DO NOTHING", [
    a.survey_id,
    a.id,
    JSON.stringify(data),
    staff.id,
  ]);
  return find();
}

// กดปุ่ม "แบบสำรวจ ภาคผนวก ข" ในนัด
router.post("/for-appointment/:appointmentId", async (req, res) => {
  const { a, status, error } = await findAppointment(req.params.appointmentId, req.staff);
  if (!a) return res.status(status).json({ ok: false, error });
  res.json({ ok: true, id: (await ensureJob(a, req.staff)).id });
});

// รูปในภาคผนวก ข ของนัดนี้ (ยังไม่มีใบ = ว่าง ไม่สร้างให้)
router.get("/for-appointment/:appointmentId", async (req, res) => {
  const { a, status, error } = await findAppointment(req.params.appointmentId, req.staff);
  if (!a) return res.status(status).json({ ok: false, error });
  const job = (await query("SELECT id, photos FROM site_surveys WHERE appointment_id = $1", [a.id])).rows[0];
  res.json({ ok: true, id: job?.id ?? null, photos: job?.photos ?? {}, missing: slotsMissing(job?.photos) });
});

// รูปมี Time Stamp จากรายการ 16 จุด → ลงช่องแรกที่ยังว่าง (เต็มแล้ว = ไม่เขียนทับ) / key กันรูปซ้ำเวลาส่งใหม่
router.post("/for-appointment/:appointmentId/photos", express.raw({ type: "image/jpeg", limit: MAX_PHOTO_BYTES }), async (req, res) => {
  const { a, status, error } = await findAppointment(req.params.appointmentId, req.staff);
  if (!a) return res.status(status).json({ ok: false, error });
  const slot = String(req.query.slot || "");
  const key = String(req.query.key || "");
  if (!Object.hasOwn(SLOTS, slot) || !/^[\w-]{8,60}$/.test(key)) return res.status(400).json({ ok: false, error: "ช่องรูปไม่ถูกต้อง" });
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) return res.status(400).json({ ok: false, error: "ไม่ได้รับรูป" });
  const job = await ensureJob(a, req.staff);
  const now = Array.isArray(job.photos?.[slot]) ? job.photos[slot] : [];
  const count = SLOTS[slot];
  const full = Array.from({ length: count }, (_, i) => now[i]).every(Boolean);
  if (full || now.some((p) => p?.key === key)) return res.json({ ok: true, id: job.id, photos: job.photos, added: false });
  const path = await photoStore.save(`site-surveys/${job.id}/${slot}-${key}.jpg`, req.body, "image/jpeg");
  const entry = { ...photoEntry(req, path), key };
  // เลือกช่องว่างในคำสั่งเดียวกับที่บันทึก — ช่าง 2 คนส่งพร้อมกันก็ไม่ทับกัน
  const empty = `SELECT min(i) FROM generate_series(0, $5::int - 1) i WHERE COALESCE(jsonb_typeof(site_surveys.photos->$2::text->i), 'null') = 'null'`;
  const r = await query(
    `UPDATE site_surveys SET photos = jsonb_set(
       CASE WHEN jsonb_typeof(photos->$2::text) = 'array' THEN photos ELSE jsonb_set(photos, ARRAY[$2::text], $4::jsonb) END,
       ARRAY[$2::text, (${empty})::text], $3::jsonb, true), updated_at = now()
     WHERE id = $1 AND (${empty}) IS NOT NULL AND NOT COALESCE(photos->$2::text @> jsonb_build_array(jsonb_build_object('key', $6::text)), false)
     RETURNING photos`,
    [job.id, slot, JSON.stringify(entry), JSON.stringify(Array(count).fill(null)), count, key]
  );
  if (!r.rows[0]) {
    await photoStore.remove(path);
    return res.json({ ok: true, id: job.id, photos: (await query("SELECT photos FROM site_surveys WHERE id = $1", [job.id])).rows[0]?.photos ?? {}, added: false });
  }
  res.status(201).json({ ok: true, id: job.id, photos: r.rows[0].photos, added: true });
});

router.get("/photo", async (req, res) => {
  const p = String(req.query.p || "");
  const m = /^site-surveys\/(\d+)\/[\w.-]+$/.exec(p);
  if (!m || !(await findJob(m[1], req.staff))) return res.status(404).end();
  const f = await photoStore.read(p);
  if (!f) return res.status(404).end();
  res.set("Content-Type", f.type);
  res.set("Cache-Control", "private, max-age=31536000, immutable");
  if (Buffer.isBuffer(f.body)) return res.send(f.body);
  Readable.fromWeb(f.body).pipe(res);
});

router.get("/:id", async (req, res) => {
  const job = await findJob(req.params.id, req.staff);
  if (!job) return res.status(404).json({ ok: false, error: "ไม่พบงานสำรวจ" });
  // ข้อมูลบริษัทบนใบพิมพ์ — ส่งมาให้เลย เพราะบางตำแหน่งเปิดหน้าตั้งค่าใบเสนอราคาไม่ได้
  const c = (await quoteSettings.load()).settings?.company || {};
  const settings = await loadSettings();
  const own = settings.company;
  res.json({ ok: true, job, settings, company: { name: own.name || c.name, address: own.address || c.address, phone: own.phone || c.phone } });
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
  const job = await findJob(req.params.id, req.staff);
  if (!job) return res.status(404).json({ ok: false, error: "ไม่พบงานสำรวจ" });
  // หน้าเว็บส่งมาเฉพาะช่องที่แก้ — 2 คนกรอกใบเดียวกันคนละช่องได้ ไม่ทับกัน / ลายเซ็น null = ลบ
  const data = cleanData(req.body?.data);
  const sig = cleanSig(req.body?.sig);
  const clear = ["owner", "engineer"].filter((role) => req.body?.sig?.[role] === null);
  const status = ["done", "draft"].includes(req.body?.status) ? req.body.status : null;
  const r = await query(
    "UPDATE site_surveys SET data = data || $2::jsonb, sig = (sig - $5::text[]) || $3::jsonb, status = COALESCE($4, status), updated_at = now() WHERE id = $1 RETURNING *",
    [job.id, JSON.stringify(data), JSON.stringify(sig), status, clear]
  );
  res.json({ ok: true, job: r.rows[0] });
});

router.delete("/:id", requireOwner, async (req, res) => {
  const job = await findJob(req.params.id, req.staff);
  if (!job) return res.status(404).json({ ok: false, error: "ไม่พบงานสำรวจ" });
  await query("DELETE FROM site_surveys WHERE id = $1", [job.id]);
  for (const list of Object.values(job.photos || {})) for (const p of Array.isArray(list) ? list : []) if (p?.path) await photoStore.remove(p.path);
  res.json({ ok: true });
});

// อัปโหลดรูป 1 ช่อง (รูปประทับเวลาแล้วจากมือถือ) — ส่งเป็นไฟล์ JPEG ตรงๆ ข้อมูลประกอบอยู่ใน query
router.post("/:id/photos", express.raw({ type: ["image/jpeg", "image/png"], limit: MAX_PHOTO_BYTES }), async (req, res) => {
  const job = await findJob(req.params.id, req.staff);
  if (!job) return res.status(404).json({ ok: false, error: "ไม่พบงานสำรวจ" });
  const slot = String(req.query.slot || "");
  const idx = Number(req.query.idx);
  if (!Object.hasOwn(SLOTS, slot) || !Number.isInteger(idx) || idx < 0 || idx >= SLOTS[slot]) return res.status(400).json({ ok: false, error: "ช่องรูปไม่ถูกต้อง" });
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) return res.status(400).json({ ok: false, error: "ไม่ได้รับรูป" });
  const type = req.headers["content-type"] === "image/png" ? "image/png" : "image/jpeg";
  const path = await photoStore.save(`site-surveys/${job.id}/${slot}-${idx}.${type === "image/png" ? "png" : "jpg"}`, req.body, type);
  const entry = photoEntry(req, path);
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

router.delete("/:id/photos", requireOwner, async (req, res) => {
  const job = await findJob(req.params.id, req.staff);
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
