// ใบเสนอราคา — การตั้งค่า, สาขาของพนักงาน, สร้าง/แก้/ดู/เปลี่ยนสถานะใบ
// (PDF + ลายเซ็น = รอบ 3, หน้ารายการรวม + ย้ายข้อมูลจากเว็บเดิม = รอบ 4)
const express = require("express");
const { query } = require("../db/pool");
const { requireAuth } = require("../middleware/auth");
const { can, requireOwner } = require("../lib/permissions");
const quoteSettings = require("../lib/quoteSettings");
const { buildQuote, QuoteError, sigHash, bangkokToday, addDays } = require("../lib/quoteDoc");
const { nextCustomerCode } = require("../lib/customerCode");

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

// ---------- ใบเสนอราคา ----------
const STATUSES = ["draft", "sent", "deposit", "won", "lost"];
const NO_RIGHT = { ok: false, error: "คุณไม่มีสิทธิ์ทำรายการนี้" };
const myIds = (staff) => [staff.id, ...(staff.coveringIds || [])];

// ใครเห็นใบไหน: ดูได้ทั้งหมด / เซลเห็นใบที่ตัวเองออก / ผู้สำรวจเห็นใบของลูกค้าที่ตัวเองได้รับมอบหมายไปสำรวจ
function scopeSql(staff, params) {
  if (can(staff, "quotes.viewAll")) return "TRUE";
  params.push(myIds(staff));
  const i = params.length;
  if (can(staff, "quotes.create")) return `q.created_by = ANY($${i})`;
  return `q.survey_id IN (SELECT survey_id FROM appointments WHERE type = 'site_survey' AND (assigned_staff_id = ANY($${i}) OR co_staff_ids && $${i}::int[]) AND survey_id IS NOT NULL)`;
}

// แก้ใบได้ไหม: คนแก้ราคาได้แก้ทุกใบ, เซลแก้ใบตัวเอง
const canEditQuote = (staff, row) =>
  can(staff, "quotes.editPrice") || (can(staff, "quotes.create") && myIds(staff).includes(row.created_by));

// เลขที่ใบ QT-{สาขา}-{YYYYMMDD}-{NNN} — ลำดับรวมทุกสาขาต่อวัน รันแบบ atomic
// ก่อนวันย้ายระบบจริง (ยังไม่มี app_settings 'quote_live') ใช้ TEST- นำหน้า กันเลขชนกับเว็บเดิม
async function nextDocNo(branchCode, issueDate) {
  const live = (await query("SELECT 1 FROM app_settings WHERE key = 'quote_live'")).rows.length > 0;
  const ymd = issueDate.replace(/-/g, "");
  const key = live ? ymd : `TEST-${ymd}`;
  const r = await query(
    `INSERT INTO quote_counters (counter_key, n) VALUES ($1, 1)
     ON CONFLICT (counter_key) DO UPDATE SET n = quote_counters.n + 1 RETURNING n`,
    [key]
  );
  return `${live ? "" : "TEST-"}QT-${branchCode}-${ymd}-${String(r.rows[0].n).padStart(3, "0")}`;
}

// ลูกค้ามีใบเสนอราคาแล้ว → สถานะลูกค้าเลื่อนเป็น "เสนอราคาแล้ว" (ไม่ถอยหลัง ไม่แตะลูกค้าที่ปิดไม่สำเร็จ)
async function markCustomerQuoted(surveyId, staffId) {
  if (!surveyId) return;
  const r = await query(
    "UPDATE surveys SET status = 'quoted', updated_at = now() WHERE id = $1 AND deleted_at IS NULL AND status IN ('new','survey_booked') RETURNING id",
    [surveyId]
  );
  if (r.rows[0]) {
    await query("INSERT INTO survey_history (survey_id, staff_id, action, changes) VALUES ($1, $2, 'update', $3)", [
      surveyId,
      staffId,
      JSON.stringify({ status: { from: "before_quote", to: "quoted" } }),
    ]);
  }
}

// ใบใหม่ที่ไม่ได้เลือกลูกค้า → หาลูกค้าจากเบอร์ก่อน (กันซ้ำ) ถ้าไม่เจอสร้างลูกค้าใหม่จากข้อมูลในใบ
async function findCustomerByPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 9) return null;
  const r = await query(
    `SELECT id FROM surveys WHERE deleted_at IS NULL AND regexp_replace(COALESCE(customer_phone,''), '\\D', '', 'g') LIKE $1
     ORDER BY updated_at DESC NULLS LAST, id DESC LIMIT 1`,
    [`%${digits}%`]
  );
  return r.rows[0]?.id ?? null;
}

async function createCustomerFromQuote(customer, staff, docNo) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await query(
        `INSERT INTO surveys (created_by, customer_name, customer_phone, customer_address, sales_staff_id, pp_ref, customer_code)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          staff.id,
          customer.name,
          customer.phone,
          customer.address,
          staff.role === "sales" ? staff.id : null,
          String(customer.regNo || "").replace(/\s+/g, "").toUpperCase() || null,
          await nextCustomerCode(),
        ]
      );
      const id = r.rows[0].id;
      await query("INSERT INTO survey_history (survey_id, staff_id, action, changes) VALUES ($1, $2, 'create', $3)", [
        id,
        staff.id,
        JSON.stringify({ source: { from: null, to: `ใบเสนอราคา ${docNo}` } }),
      ]);
      return id;
    } catch (err) {
      if (err.code !== "23505" || attempt >= 4) throw err;
    }
  }
}

// ร่างที่ยังไม่ครบ: บอกว่าขาดอะไร (ยังไม่มีเลขที่ใบ ยังไม่สร้างลูกค้า ดาวน์โหลด PDF / ลงนาม / เปลี่ยนสถานะไม่ได้)
function missingOf(doc, surveyId) {
  return [
    !doc.customer.phone && "เบอร์โทร",
    !surveyId && !doc.customer.address && "ที่อยู่",
    !doc.main.length && "แพ็กเกจ",
  ].filter(Boolean);
}
const INCOMPLETE = { ok: false, error: "ใบนี้ยังเป็นร่างที่ข้อมูลไม่ครบ — แก้ไขให้ครบก่อน" };

function toJson(row, staff) {
  return {
    id: row.id,
    docNo: row.doc_no,
    missing: row.missing ?? row.data?.missing ?? [],
    status: row.status,
    surveyId: row.survey_id,
    branchCode: row.branch_code,
    issueDate: row.issue_date,
    customerName: row.customer_name,
    total: Number(row.total),
    payable: Number(row.payable),
    depositAmount: row.deposit_amount == null ? null : Number(row.deposit_amount),
    depositDate: row.deposit_date,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    updatedByName: row.updated_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.data ? { data: row.data } : {}),
    ...(row.project !== undefined ? { project: row.project || "", phone: row.phone || "", sales: row.sales || "", regNo: row.reg_no || "" } : {}),
    canEdit: staff ? canEditQuote(staff, row) : false,
  };
}

const SELECT = `SELECT q.*, q.issue_date::text AS issue_date, q.deposit_date::text AS deposit_date, cb.name AS created_by_name, ub.name AS updated_by_name
  FROM quotes q LEFT JOIN staff cb ON cb.id = q.created_by LEFT JOIN staff ub ON ub.id = q.updated_by`;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// สาขาที่ใช้ออกใบ: เซลบังคับสาขาตัวเอง, คนแก้ราคาได้เลือกเอง (ค่าเริ่มต้น = สาขาตัวเอง)
async function branchRule(staff) {
  if (can(staff, "quotes.editPrice")) return null;
  const r = await query("SELECT quote_branch FROM staff WHERE id = $1", [staff.id]);
  const code = r.rows[0]?.quote_branch;
  if (!code) throw new QuoteError("คุณยังไม่มีสาขาสำหรับออกใบเสนอราคา — ให้เจ้าของตั้งสาขาก่อน");
  return code;
}

// รายการใบ (?survey_id= = เฉพาะลูกค้าคนนี้) — ไม่ส่งข้อมูลเต็มของใบ
router.get("/", requireAuth, async (req, res) => {
  if (!can(req.staff, "quotes.view")) return res.status(403).json(NO_RIGHT);
  const params = [];
  const where = [scopeSql(req.staff, params)];
  if (req.query.survey_id) {
    params.push(Number(req.query.survey_id) || 0);
    where.push(`q.survey_id = $${params.length}`);
  }
  const r = await query(
    `SELECT q.id, q.doc_no, q.status, q.survey_id, q.branch_code, q.issue_date::text AS issue_date, q.customer_name, q.total, q.payable,
            q.deposit_amount, q.deposit_date::text AS deposit_date, q.created_by, q.created_at, q.updated_at, cb.name AS created_by_name, NULL AS updated_by_name,
            q.data->'customer'->>'project' AS project, q.data->'customer'->>'phone' AS phone, q.data->'customer'->>'sales' AS sales, q.data->'customer'->>'regNo' AS reg_no, q.data->'missing' AS missing
     FROM quotes q LEFT JOIN staff cb ON cb.id = q.created_by
     WHERE ${where.join(" AND ")} ORDER BY q.issue_date DESC, q.id DESC LIMIT 500`,
    params
  );
  res.json({ ok: true, quotes: r.rows.map((row) => toJson(row, req.staff)) });
});

// สาขาของฉัน (หน้าสร้างใบใช้เลือกค่าเริ่มต้น)
router.get("/me", requireAuth, async (req, res) => {
  if (!can(req.staff, "quotes.view")) return res.status(403).json(NO_RIGHT);
  const r = await query("SELECT quote_branch FROM staff WHERE id = $1", [req.staff.id]);
  res.json({ ok: true, branch: r.rows[0]?.quote_branch || null, full: can(req.staff, "quotes.editPrice"), canCreate: can(req.staff, "quotes.create") });
});

// ---------- ลายเซ็นของฉัน (เซ็นครั้งเดียว ใช้ซ้ำทุกใบ) ----------
const SIG_RE = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
const SIG_MAX = 150000;

router.get("/me/signature", requireAuth, async (req, res) => {
  if (!can(req.staff, "quotes.create")) return res.status(403).json(NO_RIGHT);
  const r = await query("SELECT signature_png FROM staff WHERE id = $1", [req.staff.id]);
  res.json({ ok: true, img: r.rows[0]?.signature_png || null });
});

router.put("/me/signature", requireAuth, async (req, res) => {
  if (!can(req.staff, "quotes.create")) return res.status(403).json(NO_RIGHT);
  const img = String(req.body?.img || "");
  if (!SIG_RE.test(img) || img.length > SIG_MAX) return res.status(400).json({ ok: false, error: "รูปลายเซ็นไม่ถูกต้องหรือใหญ่เกินไป — ลองเซ็นใหม่" });
  await query("UPDATE staff SET signature_png = $2 WHERE id = $1", [req.staff.id, img]);
  res.json({ ok: true, img });
});

router.delete("/me/signature", requireAuth, async (req, res) => {
  await query("UPDATE staff SET signature_png = NULL WHERE id = $1", [req.staff.id]);
  res.json({ ok: true });
});

// ---------- โลโก้ + ตราประทับบริษัท (เก็บในฐานข้อมูล ไม่อยู่ใน repo สาธารณะ) ----------
const IMG_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
router.get("/images", requireAuth, async (req, res) => {
  if (!can(req.staff, "quotes.view")) return res.status(403).json(NO_RIGHT);
  const r = await query("SELECT value FROM app_settings WHERE key = 'quote_images'");
  const v = r.rows[0]?.value || {};
  res.set("Cache-Control", "private, max-age=300");
  res.json({ ok: true, logo: v.logo || null, stamp: v.stamp || null });
});

router.put("/images", requireAuth, requireOwner, async (req, res) => {
  const cur = (await query("SELECT value FROM app_settings WHERE key = 'quote_images'")).rows[0]?.value || {};
  const next = { ...cur };
  for (const k of ["logo", "stamp"]) {
    if (!(k in (req.body || {}))) continue;
    const v = req.body[k];
    if (v === null || v === "") delete next[k];
    else if (typeof v === "string" && IMG_RE.test(v) && v.length <= 600000) next[k] = v;
    else return res.status(400).json({ ok: false, error: "รูปไม่ถูกต้อง หรือใหญ่เกิน 400KB" });
  }
  await query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('quote_images', $1, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(next)]
  );
  res.json({ ok: true, logo: next.logo || null, stamp: next.stamp || null });
});

// เลือกลูกค้าเพื่อสร้างใบ — ลูกค้าของฉันขึ้นก่อน แล้วตามด้วยที่อัปเดตล่าสุด + บอกว่ามีใบอยู่แล้วกี่ใบ
router.get("/customers", requireAuth, async (req, res) => {
  if (!can(req.staff, "quotes.create")) return res.status(403).json(NO_RIGHT);
  const params = [myIds(req.staff)];
  let where = "s.deleted_at IS NULL";
  const term = String(req.query.q || "").trim().slice(0, 60);
  if (term) {
    params.push(`%${term}%`);
    const digits = term.replace(/\D/g, "");
    where += ` AND (s.customer_name ILIKE $2 OR s.customer_code ILIKE $2 OR s.customer_phone ILIKE $2 OR s.pp_ref ILIKE $2`;
    if (digits.length >= 4) {
      params.push(`%${digits}%`);
      where += ` OR regexp_replace(COALESCE(s.customer_phone,''), '\\D', '', 'g') LIKE $3`;
    }
    where += ")";
  }
  const r = await query(
    `SELECT s.id, s.customer_code, s.customer_name, s.customer_phone, s.customer_address, s.pp_ref, s.status,
            (s.created_by = ANY($1) OR s.sales_staff_id = ANY($1)
              OR EXISTS (SELECT 1 FROM appointments a WHERE a.survey_id = s.id AND (a.assigned_staff_id = ANY($1) OR a.co_staff_ids && $1::int[]))) AS mine,
            (SELECT COUNT(*)::int FROM quotes q WHERE q.survey_id = s.id) AS quotes
     FROM surveys s WHERE ${where}
     ORDER BY mine DESC, s.updated_at DESC NULLS LAST, s.id DESC LIMIT 30`,
    params
  );
  res.json({ ok: true, customers: r.rows });
});

router.get("/:id", requireAuth, async (req, res) => {
  if (!can(req.staff, "quotes.view")) return res.status(403).json(NO_RIGHT);
  const params = [Number(req.params.id) || 0];
  const r = await query(`${SELECT} WHERE q.id = $1 AND ${scopeSql(req.staff, params)}`, params);
  if (!r.rows[0]) return res.status(404).json({ ok: false, error: "ไม่พบใบเสนอราคา" });
  res.json({ ok: true, quote: toJson(r.rows[0], req.staff) });
});

router.post("/", requireAuth, async (req, res) => {
  if (!can(req.staff, "quotes.create")) return res.status(403).json(NO_RIGHT);
  try {
    let surveyId = null;
    if (req.body?.surveyId) {
      const sv = await query("SELECT id FROM surveys WHERE id = $1 AND deleted_at IS NULL", [Number(req.body.surveyId) || 0]);
      if (!sv.rows[0]) throw new QuoteError("ไม่พบลูกค้าคนนี้");
      surveyId = sv.rows[0].id;
    }
    const { settings } = await quoteSettings.load();
    const branchCode = await branchRule(req.staff);
    const partial = req.body?.allowIncomplete === true;
    const doc = buildQuote(req.body?.quote, settings, { full: can(req.staff, "quotes.editPrice"), branchCode, partial });
    if (!surveyId) surveyId = await findCustomerByPhone(doc.customer.phone);
    const missing = missingOf(doc, surveyId);
    if (missing.length) {
      if (!partial) throw new QuoteError(missing.includes("ที่อยู่") ? "ลูกค้าใหม่ — กรุณาใส่ที่อยู่ (ใช้สร้างข้อมูลลูกค้า)" : `ยังขาด: ${missing.join(", ")}`);
      // ร่างที่ยังไม่ครบ: เก็บไว้ก่อน ยังไม่ออกเลขที่ใบ ยังไม่สร้าง/อัปเดตลูกค้า
      doc.missing = missing;
      const r = await query(
        `INSERT INTO quotes (doc_no, branch_code, issue_date, survey_id, customer_name, total, payable, data, created_by, updated_by)
         VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING id`,
        [doc.branch.code, doc.issueDate, surveyId, doc.customer.name, doc.totals.total, doc.totals.payable, JSON.stringify(doc), req.staff.id]
      );
      const row = (await query(`${SELECT} WHERE q.id = $1`, [r.rows[0].id])).rows[0];
      return res.status(201).json({ ok: true, quote: toJson(row, req.staff) });
    }
    const docNo = await nextDocNo(doc.branch.code, doc.issueDate);
    const r = await query(
      `INSERT INTO quotes (doc_no, branch_code, issue_date, survey_id, customer_name, total, payable, data, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING id`,
      [docNo, doc.branch.code, doc.issueDate, surveyId, doc.customer.name, doc.totals.total, doc.totals.payable, JSON.stringify(doc), req.staff.id]
    );
    if (!surveyId) {
      surveyId = await createCustomerFromQuote(doc.customer, req.staff, docNo);
      await query("UPDATE quotes SET survey_id = $2 WHERE id = $1", [r.rows[0].id, surveyId]);
    }
    await markCustomerQuoted(surveyId, req.staff.id);
    const row = (await query(`${SELECT} WHERE q.id = $1`, [r.rows[0].id])).rows[0];
    res.status(201).json({ ok: true, quote: toJson(row, req.staff) });
  } catch (err) {
    if (err instanceof QuoteError) return res.status(400).json({ ok: false, error: err.message });
    throw err;
  }
});

// แก้ใบ — เลขที่ใบไม่เปลี่ยน
router.put("/:id", requireAuth, async (req, res) => {
  const old = (await query("SELECT *, deposit_date::text AS deposit_date FROM quotes WHERE id = $1", [Number(req.params.id) || 0])).rows[0];
  if (!old) return res.status(404).json({ ok: false, error: "ไม่พบใบเสนอราคา" });
  if (!canEditQuote(req.staff, old)) return res.status(403).json(NO_RIGHT);
  try {
    const { settings } = await quoteSettings.load();
    const branchCode = await branchRule(req.staff);
    const wasIncomplete = !old.doc_no;
    const partial = wasIncomplete && req.body?.allowIncomplete === true;
    const doc = buildQuote(req.body?.quote, settings, { full: can(req.staff, "quotes.editPrice"), branchCode, keep: old.data, partial });
    if (wasIncomplete) {
      let surveyId = old.survey_id || (await findCustomerByPhone(doc.customer.phone));
      const missing = missingOf(doc, surveyId);
      if (missing.length && !partial) throw new QuoteError(`ยังขาด: ${missing.join(", ")}`);
      let docNo = null;
      if (missing.length) doc.missing = missing;
      else {
        // ครบแล้ว → ออกเลขที่ใบ (วันที่ออกเป็นวันนี้ ถ้ายังเป็นวันที่ตอนเริ่มร่าง) + ผูก/สร้างลูกค้า
        if (doc.issueDate === old.data?.issueDate && doc.issueDate < bangkokToday()) {
          doc.issueDate = bangkokToday();
          doc.validUntil = addDays(doc.issueDate, doc.validDays);
        }
        docNo = await nextDocNo(doc.branch.code, doc.issueDate);
        if (!surveyId) surveyId = await createCustomerFromQuote(doc.customer, req.staff, docNo);
        await markCustomerQuoted(surveyId, req.staff.id);
      }
      await query(
        `UPDATE quotes SET doc_no = $2, branch_code = $3, issue_date = $4, survey_id = $5, customer_name = $6, total = $7, payable = $8, data = $9,
                updated_by = $10, updated_at = now() WHERE id = $1 AND doc_no IS NULL`,
        [old.id, docNo, doc.branch.code, doc.issueDate, surveyId, doc.customer.name, doc.totals.total, doc.totals.payable, JSON.stringify(doc), req.staff.id]
      );
      const row = (await query(`${SELECT} WHERE q.id = $1`, [old.id])).rows[0];
      return res.json({ ok: true, quote: toJson(row, req.staff) });
    }
    await query(
      `UPDATE quotes SET branch_code = $2, issue_date = $3, customer_name = $4, total = $5, payable = $6, data = $7,
              updated_by = $8, updated_at = now() WHERE id = $1`,
      [old.id, doc.branch.code, doc.issueDate, doc.customer.name, doc.totals.total, doc.totals.payable, JSON.stringify(doc), req.staff.id]
    );
    const row = (await query(`${SELECT} WHERE q.id = $1`, [old.id])).rows[0];
    res.json({ ok: true, quote: toJson(row, req.staff) });
  } catch (err) {
    if (err instanceof QuoteError) return res.status(400).json({ ok: false, error: err.message });
    throw err;
  }
});

// เปลี่ยนสถานะ (+ บันทึกเงินมัดจำ ยอด/วันที่)
router.put("/:id/status", requireAuth, async (req, res) => {
  const old = (await query("SELECT *, deposit_date::text AS deposit_date FROM quotes WHERE id = $1", [Number(req.params.id) || 0])).rows[0];
  if (!old) return res.status(404).json({ ok: false, error: "ไม่พบใบเสนอราคา" });
  if (!canEditQuote(req.staff, old)) return res.status(403).json(NO_RIGHT);
  if (!old.doc_no) return res.status(400).json(INCOMPLETE);
  const status = String(req.body?.status || "");
  if (!STATUSES.includes(status)) return res.status(400).json({ ok: false, error: "สถานะไม่ถูกต้อง" });
  let amount = old.deposit_amount;
  let date = old.deposit_date;
  if ("depositAmount" in (req.body || {})) {
    const n = req.body.depositAmount === null || req.body.depositAmount === "" ? null : Number(req.body.depositAmount);
    if (n !== null && (!Number.isFinite(n) || n < 0 || n > 100000000)) return res.status(400).json({ ok: false, error: "ยอดมัดจำไม่ถูกต้อง" });
    amount = n;
  }
  if ("depositDate" in (req.body || {})) {
    const d = req.body.depositDate || null;
    if (d !== null && !ISO_DATE.test(d)) return res.status(400).json({ ok: false, error: "วันที่มัดจำไม่ถูกต้อง" });
    date = d;
  }
  await query(
    "UPDATE quotes SET status = $2, deposit_amount = $3, deposit_date = $4, updated_by = $5, updated_at = now() WHERE id = $1",
    [old.id, status, amount, date, req.staff.id]
  );
  const row = (await query(`${SELECT} WHERE q.id = $1`, [old.id])).rows[0];
  res.json({ ok: true, quote: toJson(row, req.staff) });
});

// ลงนาม / ยกเลิกลงนาม — ผู้ออกเอกสาร: คนที่แก้ใบนี้ได้, ผู้อนุมัติ: เจ้าของเท่านั้น
router.post("/:id/sign", requireAuth, async (req, res) => {
  const old = (await query("SELECT * FROM quotes WHERE id = $1", [Number(req.params.id) || 0])).rows[0];
  if (!old) return res.status(404).json({ ok: false, error: "ไม่พบใบเสนอราคา" });
  if (!old.doc_no) return res.status(400).json(INCOMPLETE);
  const role = req.body?.role;
  const action = req.body?.action === "clear" ? "clear" : "sign";
  if (!["issuer", "approver"].includes(role)) return res.status(400).json({ ok: false, error: "ข้อมูลไม่ถูกต้อง" });
  if (role === "approver" ? !req.staff.is_owner : !canEditQuote(req.staff, old)) {
    return res.status(403).json({ ok: false, error: role === "approver" ? "ลงนามผู้อนุมัติได้เฉพาะเจ้าของ" : "คุณลงนามใบนี้ไม่ได้" });
  }
  const data = old.data || {};
  data.sig = data.sig && typeof data.sig === "object" ? data.sig : {};
  if (action === "clear") {
    delete data.sig[role];
  } else {
    const me = (await query("SELECT name, signature_png FROM staff WHERE id = $1", [req.staff.id])).rows[0];
    if (!me?.signature_png) return res.status(400).json({ ok: false, code: "no_signature", error: "ยังไม่มีลายเซ็นของคุณ — เซ็นก่อนครั้งแรก" });
    data.sig[role] = { img: me.signature_png, by: me.name, uid: req.staff.id, at: bangkokToday(), hash: sigHash(data) };
  }
  await query("UPDATE quotes SET data = $2, updated_by = $3, updated_at = now() WHERE id = $1", [old.id, JSON.stringify(data), req.staff.id]);
  const row = (await query(`${SELECT} WHERE q.id = $1`, [old.id])).rows[0];
  res.json({ ok: true, quote: toJson(row, req.staff) });
});

// ลบใบ — เจ้าของเท่านั้น
router.delete("/:id", requireAuth, requireOwner, async (req, res) => {
  const r = await query("DELETE FROM quotes WHERE id = $1 RETURNING id", [Number(req.params.id) || 0]);
  if (!r.rows[0]) return res.status(404).json({ ok: false, error: "ไม่พบใบเสนอราคา" });
  res.json({ ok: true });
});

module.exports = router;
