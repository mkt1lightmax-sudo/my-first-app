const express = require("express");
const { query } = require("../db/pool");
const { requireAuth } = require("../middleware/auth");
const { can, requirePermission, requireOwner } = require("../lib/permissions");
const slots = require("../lib/surveySlots");
const location = require("../lib/location");
const { SPOTS, slotsMissing } = require("../lib/photoSpots");

const router = express.Router();

// ทุกคนที่ไปงานนี้: คนแรก (assigned_staff_id) + ผู้สำรวจที่ไปด้วยกัน (co_staff_ids)
const jobStaffIds = (a) => [a.assigned_staff_id, ...(a.co_staff_ids || [])].filter(Boolean).map(Number);
// งานของฉันไหม (รวมงานของคนที่ฉันรับฝากวันนี้)
const isMyJob = (staff, a) => jobStaffIds(a).some((id) => [staff.id, ...(staff.coveringIds || [])].includes(id));

// ไปด้วยกันได้เฉพาะงานสำรวจ — ตัดคนซ้ำ คนแรก และคนที่ไม่มีในระบบออก
async function cleanCoStaff(ids, type, mainId) {
  if (type !== "site_survey" || !mainId || !Array.isArray(ids)) return [];
  const want = [...new Set(ids.map(Number))].filter((n) => Number.isInteger(n) && n > 0 && n < 2 ** 31 && n !== Number(mainId)).slice(0, 5);
  if (!want.length) return [];
  const found = (await query("SELECT id FROM staff WHERE id = ANY($1::int[])", [want])).rows.map((r) => r.id);
  return want.filter((n) => found.includes(n));
}

// ชื่อผู้สำรวจที่ไปด้วยกัน (เรียงตามที่เลือก) + คนที่รับฝากงานถ้าหยุดวันนั้น
const CO_STAFF_SQL = `COALESCE((
              SELECT json_agg(json_build_object('id', cs2.id, 'name', cs2.name, 'cover_name', cc.name) ORDER BY array_position(a.co_staff_ids, cs2.id))
              FROM staff cs2
              LEFT JOIN staff_time_off ct ON ct.staff_id = cs2.id AND ct.off_date = (a.scheduled_start AT TIME ZONE 'Asia/Bangkok')::date
              LEFT JOIN staff cc ON cc.id = ct.cover_staff_id
              WHERE cs2.id = ANY(a.co_staff_ids)), '[]'::json) AS co_staff`;

// จำนวนรูปหน้างานของนัด (นัดติดตั้งไม่นับรูปสำรวจ / นัดสำรวจไม่นับรูปติดตั้งเสร็จ เพราะลูกค้าใช้โฟลเดอร์เดียวกัน)
const PHOTO_COUNT_SQL = `(SELECT count(*)::int FROM photo_folders pf JOIN folder_photos p ON p.folder_id = pf.id
              WHERE (pf.appointment_id = a.id OR pf.survey_id = a.survey_id)
                AND COALESCE(p.kind, '') <> CASE a.type WHEN 'installation' THEN 'survey' WHEN 'site_survey' THEN 'installed' ELSE '-' END) AS photo_count`;

// งาน (ที่ไม่ยกเลิก) และวันหยุดของช่างคนนี้ ในช่วงวันที่กำหนด — ใช้เช็กคิวสำรวจ
async function loadBusy(staffIds, fromDate, toDate, excludeId = null) {
  if (!staffIds.length) return { appts: [], offs: [] };
  const appts = await query(
    `SELECT id, type, customer_name, scheduled_start, scheduled_end, assigned_staff_id, co_staff_ids
     FROM appointments
     WHERE (assigned_staff_id = ANY($1) OR co_staff_ids && $1::int[]) AND status <> 'cancelled'
       AND scheduled_end > ($2::date - 1)::timestamptz AND scheduled_start < ($3::date + 2)::timestamptz
       AND ($4::int IS NULL OR id <> $4)`,
    [staffIds, fromDate, toDate, excludeId]
  );
  const offs = await query(
    `SELECT staff_id, off_date::text AS off_date, period FROM staff_time_off
     WHERE staff_id = ANY($1) AND off_date BETWEEN $2 AND $3`,
    [staffIds, fromDate, toDate]
  );
  return { appts: appts.rows, offs: offs.rows };
}

// งานสำรวจ: ต้องเป็นช่องคิวมาตรฐาน และช่างต้องว่าง (ยกเว้นแอดมิน/ผู้ช่วยแอดมินเลือก "เวลาอื่น")
// คืนข้อความ error หรือ null ถ้าผ่าน
async function checkSurveyBooking(staff, appt, { override, excludeId }) {
  // เช็กคิวเฉพาะงานที่ยังนัดอยู่ — ปิดงาน (เสร็จ/ยกเลิก/เลื่อน) ไม่ต้องเช็ก
  if (appt.type !== "site_survey" || (appt.status && appt.status !== "scheduled")) return null;
  const allowOverride = Boolean(override) && can(staff, "appointments.override");
  if (allowOverride) return null;
  if (!slots.isStandardSlot(appt.scheduled_start, appt.scheduled_end)) {
    return `งานสำรวจต้องเลือกช่องเวลา ${slots.SLOT_TIMES.join(" / ")} (ครั้งละ ${slots.SURVEY_HOURS} ชม.)`;
  }
  if (!appt.assigned_staff_id) return "กรุณาเลือกช่างสำรวจ";
  const day = slots.bangkokDate(appt.scheduled_start);
  const ids = jobStaffIds(appt);
  const { appts, offs } = await loadBusy(ids, day, day, excludeId);
  const window = slots.surveyWindow(appt.scheduled_start, appt.scheduled_end);
  for (const id of ids) {
    const reason = slots.conflictReason(window, appts.filter((a) => jobStaffIds(a).includes(id)), offs.filter((o) => o.staff_id === id));
    if (!reason) continue;
    const name = ids.length > 1 ? (await query("SELECT name FROM staff WHERE id = $1", [id])).rows[0]?.name : "";
    return `${name || "ช่าง"}ไม่ว่างช่วงนี้ (${reason}) — เลือกช่องเวลาอื่น`;
  }
  return null;
}

// ช่องคิวสำรวจของวันนั้น: แต่ละช่องบอกว่าช่างคนไหนว่าง / ไม่ว่างเพราะอะไร
// ?date=YYYY-MM-DD&exclude=<id งานที่กำลังแก้>
router.get("/survey-slots", requireAuth, async (req, res) => {
  const date = String(req.query.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ ok: false, error: "date ต้องเป็น YYYY-MM-DD" });
  const excludeId = req.query.exclude ? Number(req.query.exclude) : null;

  const surveyors = (await query("SELECT id, name FROM staff WHERE role = 'surveyor' ORDER BY name")).rows;
  const { appts, offs } = await loadBusy(surveyors.map((s) => s.id), date, date, excludeId);

  const result = slots.SLOT_TIMES.map((time) => {
    const window = slots.slotWindow(date, time);
    const free = [];
    const busy = [];
    for (const s of surveyors) {
      const reason = slots.conflictReason(
        window,
        appts.filter((a) => jobStaffIds(a).includes(s.id)),
        offs.filter((o) => o.staff_id === s.id)
      );
      if (reason) busy.push({ id: s.id, name: s.name, reason });
      else free.push({ id: s.id, name: s.name });
    }
    return { time, start: window.work.start.toISOString(), end: window.work.end.toISOString(), free, busy };
  });

  res.json({ ok: true, date, surveyors, slots: result });
});

// งานเกี่ยวกับ: ค่าเริ่มต้น 3 อย่าง + ที่ทีมเคยพิมพ์เอง
const DEFAULT_CATEGORY = "โซลาร์";
const BASE_CATEGORIES = ["โซลาร์", "โคมไฟ", "โคมถนน"];
const cleanCategory = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 40) || DEFAULT_CATEGORY;

const EDITABLE_FIELDS = [
  "type",
  "category",
  "survey_id",
  "customer_name",
  "customer_phone",
  "customer_address",
  "map_url",
  "latitude",
  "longitude",
  "scheduled_start",
  "scheduled_end",
  "assigned_staff_id",
  "co_staff_ids",
  "status",
  "notes",
  // ค่าสำรวจ (เปลี่ยนได้เฉพาะคนที่มีสิทธิ์ appointments.fee)
  "survey_fee",
  "survey_fee_paid",
  "survey_fee_note",
  "survey_fee_paid_at",
  "survey_fee_paid_by",
];

const FEE_FIELDS = ["survey_fee", "survey_fee_paid", "survey_fee_note"];

// ทำความสะอาดค่าสำรวจจากฟอร์ม + ใส่ว่าใครกดจ่ายแล้วเมื่อไหร่ (ไม่รับค่าพวกนี้จากหน้าเว็บตรงๆ)
function applyFeeFields(body, existing, staff) {
  delete body.survey_fee_paid_at;
  delete body.survey_fee_paid_by;
  if ("survey_fee" in body) {
    const n = Number(body.survey_fee);
    body.survey_fee = body.survey_fee === "" || body.survey_fee == null || !Number.isFinite(n) || n <= 0 ? null : n;
  }
  if ("survey_fee_note" in body) body.survey_fee_note = String(body.survey_fee_note || "").trim() || null;
  if ("survey_fee_paid" in body) {
    body.survey_fee_paid = Boolean(body.survey_fee_paid);
    const was = Boolean(existing?.survey_fee_paid);
    if (body.survey_fee_paid && !was) {
      body.survey_fee_paid_at = new Date();
      body.survey_fee_paid_by = staff.id;
    } else if (!body.survey_fee_paid && was) {
      body.survey_fee_paid_at = null;
      body.survey_fee_paid_by = null;
    }
  }
}

// มีการเปลี่ยนค่าสำรวจไหม (เทียบกับของเดิม)
function feeChanged(body, existing) {
  const norm = (f, v) => (v == null || v === "" ? "" : f === "survey_fee" ? String(Number(v)) : f === "survey_fee_paid" ? String(Boolean(v)) : String(v));
  return FEE_FIELDS.some((f) => f in body && norm(f, body[f]) !== norm(f, existing?.[f] ?? (f === "survey_fee_paid" ? false : null)));
}

const TYPE_LABELS = {
  site_survey: "สำรวจหน้างาน",
  presentation: "นำเสนองาน",
  installation: "ติดตั้ง",
};

// นัดหมายที่ผูกกับลูกค้า → เลื่อนสถานะลูกค้าตามขั้นตอนการขายให้อัตโนมัติ (ไม่ถอยหลัง, ไม่แตะลูกค้าที่ "ไม่สนใจ")
const STATUS_ORDER = ["new", "survey_booked", "quoted", "won"];
const STATUS_FOR_TYPE = { site_survey: "survey_booked", presentation: "quoted", installation: "won" };
async function advanceCustomerStatus(appointment, staffId) {
  const target = STATUS_FOR_TYPE[appointment.type];
  if (!appointment.survey_id || !target || appointment.status === "cancelled") return;
  const sv = (await query("SELECT id, status FROM surveys WHERE id = $1 AND deleted_at IS NULL", [appointment.survey_id])).rows[0];
  if (!sv || sv.status === "lost" || STATUS_ORDER.indexOf(sv.status) >= STATUS_ORDER.indexOf(target)) return;
  await query("UPDATE surveys SET status = $2, updated_at = now() WHERE id = $1", [sv.id, target]);
  await query("INSERT INTO survey_history (survey_id, staff_id, action, changes) VALUES ($1, $2, 'update', $3)", [
    sv.id,
    staffId,
    JSON.stringify({ status: { from: sv.status, to: target } }),
  ]);
}

// สร้างแจ้งเตือนให้พนักงานที่ถูกมอบหมายงาน (ไม่แจ้งเตือนตัวเอง และคนที่อยู่ในงานนี้อยู่แล้ว)
async function notifyAssignment(appointment, actingStaffId, alreadyIds = []) {
  const to = jobStaffIds(appointment).filter((id) => id !== actingStaffId && !alreadyIds.includes(id));
  if (!to.length) return;

  const typeLabel =
    (TYPE_LABELS[appointment.type] ?? appointment.type) +
    (appointment.category && appointment.category !== DEFAULT_CATEGORY ? ` (${appointment.category})` : "");
  const date = new Date(appointment.scheduled_start).toLocaleString("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const message = `คุณได้รับมอบหมายงาน${typeLabel}: ${appointment.customer_name} วันที่ ${date}`;

  await query("INSERT INTO notifications (staff_id, type, message, appointment_id) SELECT unnest($1::int[]), $2, $3, $4", [
    to,
    "appointment_assigned",
    message,
    appointment.id,
  ]);
}

// ปุ่ม "งานเกี่ยวกับ": ค่าเริ่มต้นก่อน แล้วตามด้วยที่ทีมใช้บ่อย
router.get("/categories", requireAuth, async (req, res) => {
  const r = await query("SELECT category, COUNT(*)::int AS n FROM appointments GROUP BY category ORDER BY n DESC, category LIMIT 30");
  const extra = r.rows.map((x) => x.category).filter((c) => c && !BASE_CATEGORIES.includes(c));
  res.json({ ok: true, categories: [...BASE_CATEGORIES, ...extra] });
});

router.post("/", requireAuth, requirePermission("appointments.create"), async (req, res) => {
  const { type, customer_name, scheduled_start, scheduled_end } = req.body;
  if (!type || !customer_name || !scheduled_start || !scheduled_end) {
    return res.status(400).json({ ok: false, error: "type, customer_name, scheduled_start, scheduled_end is required" });
  }

  // ช่องบังคับ: เบอร์โทร, ที่อยู่หรือลิงก์แผนที่, ผู้รับผิดชอบ
  const missing = [];
  if (!/^0\d{8,9}$/.test(String(req.body.customer_phone || "").replace(/[\s-]/g, ""))) missing.push("เบอร์โทร");
  if (!String(req.body.customer_address || "").trim() && !String(req.body.map_url || "").trim()) missing.push("ที่อยู่ หรือ ลิงก์แผนที่");
  if (!req.body.assigned_staff_id) missing.push("ผู้รับผิดชอบ");
  if (missing.length) return res.status(400).json({ ok: false, error: `กรุณากรอก: ${missing.join(", ")}` });
  const mapUrl = /^https?:\/\//i.test(String(req.body.map_url || "").trim()) ? String(req.body.map_url).trim() : null;
  const hoursError = slots.workHoursError(scheduled_start, scheduled_end);
  if (hoursError) return res.status(400).json({ ok: false, error: hoursError });

  req.body.co_staff_ids = await cleanCoStaff(req.body.co_staff_ids, req.body.type, req.body.assigned_staff_id);
  const slotError = await checkSurveyBooking(req.staff, { ...req.body, status: req.body.status ?? "scheduled" }, { override: req.body.override });
  if (slotError) return res.status(409).json({ ok: false, error: slotError });

  const result = await query(
    `INSERT INTO appointments (
       type, survey_id, customer_name, customer_phone, customer_address,
       scheduled_start, scheduled_end, assigned_staff_id, status, notes, created_by, map_url, latitude, longitude, category, co_staff_ids
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     RETURNING *`,
    [
      req.body.type,
      req.body.survey_id ?? null,
      req.body.customer_name,
      req.body.customer_phone ?? null,
      req.body.customer_address ?? null,
      req.body.scheduled_start,
      req.body.scheduled_end,
      req.body.assigned_staff_id ?? null,
      req.body.status ?? "scheduled",
      req.body.notes ?? null,
      req.staff.id,
      mapUrl,
      Number.isFinite(Number(req.body.latitude)) && req.body.latitude !== null && req.body.latitude !== undefined ? Number(req.body.latitude) : null,
      Number.isFinite(Number(req.body.longitude)) && req.body.longitude !== null && req.body.longitude !== undefined ? Number(req.body.longitude) : null,
      cleanCategory(req.body.category),
      req.body.co_staff_ids,
    ]
  );

  let created = result.rows[0];
  if (FEE_FIELDS.some((f) => f in req.body) && feeChanged(req.body, null)) {
    if (can(req.staff, "appointments.fee")) {
      const fee = { ...req.body };
      applyFeeFields(fee, null, req.staff);
      created = (
        await query(
          `UPDATE appointments SET survey_fee = $1, survey_fee_paid = $2, survey_fee_note = $3, survey_fee_paid_at = $4, survey_fee_paid_by = $5
           WHERE id = $6 RETURNING *`,
          [fee.survey_fee ?? null, fee.survey_fee_paid ?? false, fee.survey_fee_note ?? null, fee.survey_fee_paid_at ?? null, fee.survey_fee_paid_by ?? null, created.id]
        )
      ).rows[0];
    }
  }

  await notifyAssignment(created, req.staff.id);
  await advanceCustomerStatus(created, req.staff.id);

  res.status(201).json({ ok: true, appointment: created });
});

router.get("/", requireAuth, async (req, res) => {
  const conditions = [];
  const params = [];

  if (req.query.from) {
    params.push(req.query.from);
    // งานหลายวัน: นับงานที่ยังไม่จบในช่วงนี้ด้วย (เริ่มก่อนช่วงแต่จบในช่วง)
    conditions.push(`a.scheduled_end >= $${params.length}`);
  }
  if (req.query.to) {
    params.push(req.query.to);
    conditions.push(`a.scheduled_start <= $${params.length}`);
  }
  if (req.query.type) {
    params.push(req.query.type);
    conditions.push(`a.type = $${params.length}`);
  }
  if (req.query.category) {
    params.push(String(req.query.category));
    conditions.push(`a.category = $${params.length}`);
  }
  if (req.query.assigned_staff_id) {
    params.push(req.query.assigned_staff_id);
    conditions.push(`(a.assigned_staff_id = $${params.length} OR $${params.length}::int = ANY(a.co_staff_ids))`);
  }
  if (req.query.status) {
    params.push(req.query.status);
    conditions.push(`a.status = $${params.length}`);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await query(
    `SELECT a.*, s.name AS assigned_staff_name, s.role AS assigned_staff_role,
            ${CO_STAFF_SQL},
            ${PHOTO_COUNT_SQL},
            sv.customer_code, cs.name AS sales_name, fp.name AS survey_fee_paid_by_name,
            sv.latitude AS survey_latitude, sv.longitude AS survey_longitude, sv.map_url AS survey_map_url,
            cv.name AS cover_name, cb.name AS closed_by_name
     FROM appointments a
     LEFT JOIN staff s ON s.id = a.assigned_staff_id
     LEFT JOIN surveys sv ON sv.id = a.survey_id
     LEFT JOIN staff cs ON cs.id = sv.sales_staff_id
     LEFT JOIN staff fp ON fp.id = a.survey_fee_paid_by
     LEFT JOIN staff_time_off tof ON tof.staff_id = a.assigned_staff_id AND tof.cover_staff_id IS NOT NULL
          AND tof.off_date = (a.scheduled_start AT TIME ZONE 'Asia/Bangkok')::date
     LEFT JOIN staff cv ON cv.id = tof.cover_staff_id
     LEFT JOIN staff cb ON cb.id = a.closed_by
     ${where}
     ORDER BY a.scheduled_start ASC`,
    params
  );
  res.json({ ok: true, appointments: result.rows });
});

// นัดสำรวจ: ถ่ายครบกี่จุดจาก 16 / ภาคผนวก ข ขาดกี่รูป
async function surveyPhotoProgress(a) {
  const f = await query(
    `SELECT pf.spots_na, ARRAY(SELECT DISTINCT p.spot FROM folder_photos p WHERE p.folder_id = pf.id AND p.spot IS NOT NULL) AS shot
     FROM photo_folders pf WHERE pf.appointment_id = $1 OR pf.survey_id = $2 ORDER BY (pf.appointment_id = $1) IS TRUE DESC LIMIT 1`,
    [a.id, a.survey_id]
  );
  const done = new Set([...(f.rows[0]?.shot || []), ...(f.rows[0]?.spots_na || [])]);
  const s = await query("SELECT photos FROM site_surveys WHERE appointment_id = $1", [a.id]);
  return { spotsDone: SPOTS.filter((k) => done.has(k)).length, spotsTotal: SPOTS.length, formMissing: slotsMissing(s.rows[0]?.photos) };
}

router.get("/:id", requireAuth, async (req, res) => {
  const result = await query(
    `SELECT a.*, s.name AS assigned_staff_name, s.role AS assigned_staff_role,
            ${CO_STAFF_SQL},
            ${PHOTO_COUNT_SQL},
            sv.customer_code, cs.name AS sales_name, fp.name AS survey_fee_paid_by_name,
            sv.latitude AS survey_latitude, sv.longitude AS survey_longitude, sv.map_url AS survey_map_url,
            cv.name AS cover_name, cb.name AS closed_by_name
     FROM appointments a
     LEFT JOIN staff s ON s.id = a.assigned_staff_id
     LEFT JOIN surveys sv ON sv.id = a.survey_id
     LEFT JOIN staff cs ON cs.id = sv.sales_staff_id
     LEFT JOIN staff fp ON fp.id = a.survey_fee_paid_by
     LEFT JOIN staff_time_off tof ON tof.staff_id = a.assigned_staff_id AND tof.cover_staff_id IS NOT NULL
          AND tof.off_date = (a.scheduled_start AT TIME ZONE 'Asia/Bangkok')::date
     LEFT JOIN staff cv ON cv.id = tof.cover_staff_id
     LEFT JOIN staff cb ON cb.id = a.closed_by
     WHERE a.id = $1`,
    [req.params.id]
  );
  if (!result.rows[0]) {
    return res.status(404).json({ ok: false, error: "appointment not found" });
  }
  const a = result.rows[0];
  const canUpdateLocation = a.survey_id
    ? await location.canUpdateSurveyLocation(req.staff, a.survey_id)
    : can(req.staff, "location.update") || isMyJob(req.staff, a);
  const canUsePhotos = can(req.staff, "photos.use") || isMyJob(req.staff, a);
  const photoProgress = canUsePhotos && a.type === "site_survey" ? await surveyPhotoProgress(a) : null;
  res.json({ ok: true, appointment: a, canUpdateLocation, canUsePhotos, photoProgress });
});

// อัปเดตตำแหน่งหน้างาน — ผูกกับลูกค้า = อัปเดตที่ลูกค้า (ทุกนัดของลูกค้าใช้ตำแหน่งเดียวกัน)
router.put("/:id/location", requireAuth, async (req, res) => {
  const a = (await query("SELECT id, survey_id, assigned_staff_id, co_staff_ids FROM appointments WHERE id = $1", [req.params.id])).rows[0];
  if (!a) return res.status(404).json({ ok: false, error: "appointment not found" });
  const allowed = a.survey_id
    ? await location.canUpdateSurveyLocation(req.staff, a.survey_id)
    : can(req.staff, "location.update") || isMyJob(req.staff, a);
  if (!allowed) return res.status(403).json({ ok: false, error: "อัปเดตตำแหน่งได้เฉพาะแอดมิน หรือช่างที่ได้รับมอบหมายงานนี้" });
  const p = location.parseLatLng(req.body);
  if (!p) return res.status(400).json({ ok: false, error: "พิกัดไม่ถูกต้อง" });
  const url = location.googleMapsUrl(p.lat, p.lng);
  await query("UPDATE appointments SET latitude = $2, longitude = $3, map_url = $4, updated_at = now() WHERE id = $1", [a.id, p.lat, p.lng, url]);
  if (a.survey_id) await location.saveSurveyLocation(a.survey_id, req.staff.id, p);
  res.json({ ok: true, location: { latitude: p.lat, longitude: p.lng, map_url: url } });
});

// ปิดงาน (เสร็จสิ้น / ยกเลิก) — เจ้าของ, แอดมิน, ผู้ช่วยแอดมิน หรือคนที่ได้รับมอบหมายงานนี้ (รวมคนที่รับฝากงานวันนี้)
// body: { status: "completed" | "cancelled" }
router.post("/:id/close", requireAuth, async (req, res) => {
  const status = req.body?.status;
  if (!["completed", "cancelled"].includes(status)) return res.status(400).json({ ok: false, error: "สถานะไม่ถูกต้อง" });
  const a = (await query("SELECT id, assigned_staff_id, co_staff_ids, status FROM appointments WHERE id = $1", [req.params.id])).rows[0];
  if (!a) return res.status(404).json({ ok: false, error: "appointment not found" });
  const mine = isMyJob(req.staff, a);
  const isManager = can(req.staff, "appointments.editAny");
  // ยกเลิกงาน = เรื่องของธุรกิจ ให้เฉพาะเจ้าของ / แอดมิน / ผู้ช่วยแอดมิน — คนทำงานกด "เสร็จสิ้น" ได้อย่างเดียว
  if (status === "cancelled" && !isManager) {
    return res.status(403).json({ ok: false, error: "ยกเลิกงานได้เฉพาะเจ้าของและแอดมิน" });
  }
  if (!isManager && !mine) {
    return res.status(403).json({ ok: false, error: "ปิดงานได้เฉพาะแอดมิน หรือคนที่ได้รับมอบหมายงานนี้" });
  }
  const r = await query(
    "UPDATE appointments SET status = $2, closed_by = $3, closed_at = now(), updated_at = now() WHERE id = $1 RETURNING *",
    [a.id, status, req.staff.id]
  );
  res.json({ ok: true, appointment: r.rows[0] });
});

router.patch("/:id", requireAuth, async (req, res) => {
  const existing = await query("SELECT * FROM appointments WHERE id = $1", [req.params.id]);
  if (!existing.rows[0]) {
    return res.status(404).json({ ok: false, error: "appointment not found" });
  }

  // ผู้สำรวจ/ช่างติดตั้ง แก้ได้เฉพาะงานที่มอบหมายให้ตัวเอง และย้ายงานไปให้คนอื่นไม่ได้
  if (!can(req.staff, "appointments.editAny")) {
    const ownJob = can(req.staff, "appointments.editOwn") && jobStaffIds(existing.rows[0]).includes(req.staff.id);
    if (!ownJob) {
      return res.status(403).json({ ok: false, error: "คุณไม่มีสิทธิ์แก้งานนี้" });
    }
    if ("assigned_staff_id" in req.body && Number(req.body.assigned_staff_id) !== existing.rows[0].assigned_staff_id) {
      return res.status(403).json({ ok: false, error: "คุณย้ายงานไปให้คนอื่นไม่ได้" });
    }
    delete req.body.co_staff_ids;
  }

  // ค่าสำรวจ: เปลี่ยนได้เฉพาะแอดมิน / ผู้ช่วยแอดมิน / เซล — คนอื่นส่งมาก็ไม่สนใจค่าที่ไม่เปลี่ยน
  if (feeChanged(req.body, existing.rows[0])) {
    if (!can(req.staff, "appointments.fee")) return res.status(403).json({ ok: false, error: "คุณแก้ค่าสำรวจไม่ได้" });
  } else {
    for (const f of FEE_FIELDS) delete req.body[f];
  }
  applyFeeFields(req.body, existing.rows[0], req.staff);
  if ("category" in req.body) req.body.category = cleanCategory(req.body.category);

  if ("map_url" in req.body) {
    const t = String(req.body.map_url || "").trim();
    req.body.map_url = /^https?:\/\//i.test(t) ? t : null;
  }

  // ผู้สำรวจที่ไปด้วยกัน: จัดให้ตรงกับประเภทงานและคนแรกเสมอ (เปลี่ยนเป็นงานอื่น = ล้าง)
  if (["co_staff_ids", "assigned_staff_id", "type"].some((f) => f in req.body)) {
    const m = { ...existing.rows[0], ...req.body };
    req.body.co_staff_ids = await cleanCoStaff(m.co_staff_ids, m.type, m.assigned_staff_id);
  }

  // เปลี่ยนเวลา / ช่าง / ประเภท / เปิดงานที่ยกเลิกกลับมา → เช็กคิวสำรวจใหม่
  // (เทียบเวลาระดับนาที เพราะฟอร์มส่งมาแค่ระดับนาที)
  const norm = (f, v) => (v == null || v === "" ? "" : f.startsWith("scheduled") ? String(Math.floor(new Date(v).getTime() / 60000)) : String(v));
  const scheduleChanged = ["type", "scheduled_start", "scheduled_end", "assigned_staff_id", "co_staff_ids", "status"].some(
    (f) => f in req.body && norm(f, req.body[f]) !== norm(f, existing.rows[0][f])
  );
  // เปลี่ยนเวลา → ต้องอยู่ในเวลาทำงาน 08:00–18:00
  const timeChanged = ["scheduled_start", "scheduled_end"].some((f) => f in req.body && norm(f, req.body[f]) !== norm(f, existing.rows[0][f]));
  if (timeChanged) {
    const m = { ...existing.rows[0], ...req.body };
    const hoursError = slots.workHoursError(m.scheduled_start, m.scheduled_end);
    if (hoursError) return res.status(400).json({ ok: false, error: hoursError });
  }
  if (scheduleChanged) {
    const merged = { ...existing.rows[0], ...req.body };
    const slotError = await checkSurveyBooking(req.staff, merged, { override: req.body.override, excludeId: existing.rows[0].id });
    if (slotError) return res.status(409).json({ ok: false, error: slotError });
  }

  const setClauses = [];
  const params = [];
  for (const field of EDITABLE_FIELDS) {
    if (field in req.body) {
      params.push(req.body[field]);
      setClauses.push(`${field} = $${params.length}`);
    }
  }
  if (setClauses.length === 0) {
    return res.status(400).json({ ok: false, error: "no fields to update" });
  }
  // เปลี่ยนสถานะเป็นเสร็จ/ยกเลิก → บันทึกคนปิดงาน / กลับเป็นนัดหมาย → ล้าง
  if ("status" in req.body && req.body.status !== existing.rows[0].status) {
    const closing = ["completed", "cancelled"].includes(req.body.status);
    params.push(closing ? req.staff.id : null);
    setClauses.push(`closed_by = $${params.length}`);
    setClauses.push(closing ? "closed_at = now()" : "closed_at = NULL");
  }
  params.push(new Date());
  setClauses.push(`updated_at = $${params.length}`);
  params.push(req.params.id);

  const result = await query(
    `UPDATE appointments SET ${setClauses.join(", ")} WHERE id = $${params.length} RETURNING *`,
    params
  );

  const updated = result.rows[0];
  await advanceCustomerStatus(updated, req.staff.id);
  await notifyAssignment(updated, req.staff.id, jobStaffIds(existing.rows[0]));

  res.json({ ok: true, appointment: updated });
});

// ลบนัดหมายถาวร — เฉพาะเจ้าของระบบ (คนอื่นใช้สถานะ "ยกเลิก" แทน)
router.delete("/:id", requireAuth, requireOwner, async (req, res) => {
  const result = await query("DELETE FROM appointments WHERE id = $1 RETURNING id", [req.params.id]);
  if (!result.rows[0]) {
    return res.status(404).json({ ok: false, error: "appointment not found" });
  }
  res.json({ ok: true });
});

module.exports = router;
