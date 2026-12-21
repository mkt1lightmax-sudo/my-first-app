// สร้าง/ตรวจข้อมูลใบเสนอราคาก่อนบันทึก — เซิร์ฟเวอร์เป็นคนตัดสินเสมอ (ไม่เชื่อตัวเลขจากหน้าเว็บ)
// เซล: ราคา/ข้อความดึงจากการตั้งค่า, ใส่ส่วนลดไม่ได้, VAT/หมายเหตุใช้ค่ากลาง, ราคาแบบก่อน VAT เท่านั้น
const crypto = require("crypto");
const { computeTotals, r2, isPpsSmall, notesFor, SURVEY_DEPOSIT } = require("./quoteCalc");

class QuoteError extends Error {}

const MAX_LINES = 60;
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, r2(n)));
};

// เบอร์ไทย 9-10 หลักขึ้นต้น 0 (รับ +66) → 081-234-5678 / 02-123-4567
function formatThaiPhone(raw) {
  let d = String(raw || "").replace(/[^\d+]/g, "");
  if (d.startsWith("+66")) d = "0" + d.slice(3);
  else if (d.startsWith("66") && d.length >= 11) d = "0" + d.slice(2);
  d = d.replace(/\D/g, "");
  if (!/^0\d{8,9}$/.test(d)) return null;
  if (d.length === 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
  return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
}

function formatTaxId(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length !== 13) return null;
  return `${d[0]}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d[12]}`;
}

function cleanCustomer(c = {}, partial = false) {
  const name = str(c.name, 200);
  if (!name) throw new QuoteError("กรุณาใส่ชื่อลูกค้า");
  const phone = formatThaiPhone(c.phone) || "";
  // ร่างที่ยังไม่ครบ: ยังไม่มีเบอร์ได้ แต่ถ้าใส่มาแล้วต้องถูกต้อง
  if (!phone && !(partial && !str(c.phone, 40))) throw new QuoteError("เบอร์โทรไม่ถูกต้อง (เบอร์ไทย 9-10 หลัก ขึ้นต้นด้วย 0)");
  const email = str(c.email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new QuoteError("อีเมลไม่ถูกต้อง");
  let taxId = str(c.taxId, 30);
  if (taxId) {
    taxId = formatTaxId(taxId);
    if (!taxId) throw new QuoteError("เลขผู้เสียภาษีต้องมี 13 หลัก");
  }
  return {
    name,
    phone,
    address: str(c.address, 500),
    email,
    taxId,
    regNo: str(c.regNo, 40).replace(/\s+/g, "").toUpperCase(),
    project: str(c.project, 200),
    sales: str(c.sales, 100),
  };
}

const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
function bangkokToday() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

// แพ็กเกจที่เลือก → บรรทัดรายการ (ข้อความ+ราคาจากการตั้งค่า)
function packageLine(p, qty = 1) {
  return {
    desc: p.desc ? `${p.name}\n${p.desc}` : p.name,
    qty,
    unit: p.unit,
    price: p.price,
    disc: 0,
    inc: 1,
    lock: 1,
    pkgId: p.id,
  };
}

// รายการอุปกรณ์เสริมใช้ได้กับแพ็กเกจนี้ไหม (kw = 0 ใช้ได้ทุกขนาด, brand ว่าง = ทุกยี่ห้อ)
const catalogFits = (c, pkg) =>
  (!c.kw || (pkg && Number(pkg.kw) === Number(c.kw))) && (!c.brand || (pkg && pkg.brand === c.brand));

// รายการที่แอดมินพิมพ์เอง/แก้ราคาเอง
// inc ของอุปกรณ์เสริม: 1 = รวมในยอด, 0 = ไม่รวม (ตัวเลือก), 2 = ฟรี (แสดงมูลค่า ไม่นับยอด — ตั้งได้เฉพาะคนแก้ราคาได้)
function incOf(v) {
  const n = Number(v);
  return n === 0 ? 0 : n === 2 ? 2 : 1;
}

function freeLine(l) {
  return {
    desc: str(l?.desc, 4000),
    qty: num(l?.qty, 0, 100000),
    unit: str(l?.unit, 20) || "ชุด",
    price: num(l?.price, -100000000, 100000000),
    disc: num(l?.disc, 0, 100000000),
    inc: incOf(l?.inc),
    lock: l?.lock ? 1 : 0,
    ...(l?.pkgId ? { pkgId: str(l.pkgId, 20) } : {}),
    ...(l?.catId ? { catId: str(l.catId, 20) } : {}),
  };
}

/**
 * input = ข้อมูลจากหน้าเว็บ, settings = การตั้งค่าปัจจุบัน
 * opts.full = แก้ราคา/ส่วนลด/รายการเองได้ (เจ้าของ แอดมิน ผู้ช่วย)
 * opts.branchCode = สาขาที่บังคับ (เซล = สาขาตัวเอง)
 * opts.keep = ใบเดิม (ตอนแก้ไข) — เก็บสำเนาบริษัท/ธนาคาร/ลายเซ็นเดิมไว้
 * opts.partial = ร่างที่ยังไม่ครบ — ยังไม่มีเบอร์โทร / ยังไม่เลือกแพ็กเกจได้
 */
function buildQuote(input, settings, opts = {}) {
  if (!settings) throw new QuoteError("ยังไม่ได้ตั้งค่าใบเสนอราคา — ติดต่อเจ้าของ");
  const q = input && typeof input === "object" ? input : {};
  const full = Boolean(opts.full);
  const keep = opts.keep || null;

  const branchCode = opts.branchCode || str(q.branch?.code ?? q.branch, 5);
  const branch = settings.branches.find((b) => b.code === branchCode);
  if (!branch) throw new QuoteError(opts.branchCode ? "สาขาของคุณไม่มีในการตั้งค่า — ติดต่อเจ้าของ" : "กรุณาเลือกสาขา");

  const partial = Boolean(opts.partial);
  const customer = cleanCustomer(q.customer, partial);
  const pkgById = new Map(settings.packages.map((p) => [p.id, p]));
  const catById = new Map(settings.catalog.map((c) => [c.id, c]));

  let main;
  let optLines;
  let billDisc = 0;
  let vat = settings.defaults.vat;
  let priceMode = "ex";
  let notes = settings.notes;
  let issueDate = keep?.issueDate || bangkokToday();
  let validDays = settings.defaults.validDays;

  const inMain = Array.isArray(q.main) ? q.main.slice(0, MAX_LINES) : [];
  const inOpts = Array.isArray(q.opts) ? q.opts.slice(0, MAX_LINES) : [];

  if (full) {
    main = inMain.map(freeLine).filter((l) => l.desc);
    optLines = inOpts.map(freeLine).filter((l) => l.desc);
    billDisc = num(q.billDisc, 0, 100000000);
    vat = num(q.vat ?? settings.defaults.vat, 0, 30);
    // ราคาในระบบเป็นราคาก่อน VAT เสมอ — บวก VAT ให้ทุกใบ (ใบเดิมจากระบบเก่าที่ตั้ง "รวม VAT" คงไว้แบบเดิม)
    priceMode = keep?.priceMode === "inc" ? "inc" : "ex";
    notes = (Array.isArray(q.notes) ? q.notes : settings.notes)
      .slice(0, 60)
      .map((n) => (typeof n === "string" ? n.replace(/\s+$/, "").slice(0, 1000) : ""))
      .filter((n) => n.trim());
    if (isDate(q.issueDate)) issueDate = q.issueDate;
    validDays = Math.round(num(q.validDays ?? settings.defaults.validDays, 0, 365));
  } else {
    // เซล: เอาเฉพาะรหัสแพ็กเกจ/อุปกรณ์ แล้วดึงข้อความและราคาจากการตั้งค่าเอง
    // แก้ใบเดิม: ค่าที่ทีมตั้งไว้ (ส่วนลด VAT โหมดราคา หมายเหตุ วันยืนราคา ราคา/ส่วนลดรายการ) อยู่ต่อ ไม่รีเซ็ต
    // รายการที่ทีมพิมพ์เอง: เซลแก้ไม่ได้ แต่บันทึกต่อได้ (ต้องเหมือนเดิมทุกช่อง)
    const oldMain = Array.isArray(keep?.main) ? keep.main : [];
    const oldOpts = Array.isArray(keep?.opts) ? keep.opts : [];
    const sameLine = (a, b) =>
      String(a?.desc || "").trim() === String(b?.desc || "").trim() &&
      Number(a?.qty) === Number(b?.qty) &&
      String(a?.unit || "") === String(b?.unit || "") &&
      Number(a?.price) === Number(b?.price) &&
      Number(a?.disc || 0) === Number(b?.disc || 0);
    const keptCustom = (l, olds, used) => {
      const i = olds.findIndex((o, k) => !used.has(k) && !o.pkgId && !o.catId && sameLine(o, l));
      if (i < 0) throw new QuoteError("รายการที่พิมพ์เองแก้ได้เฉพาะแอดมิน/ผู้ช่วย");
      used.add(i);
      return { ...olds[i] };
    };
    main = [];
    const usedMain = new Set();
    for (const l of inMain) {
      if (!l?.pkgId) {
        main.push(keptCustom(l, oldMain, usedMain));
        continue;
      }
      const prev = oldMain.find((o) => o.pkgId === l.pkgId);
      const p = pkgById.get(l.pkgId);
      if (prev) main.push({ ...prev, qty: 1 });
      else if (p && p.price > 0) main.push(packageLine(p, 1));
      else if (p) throw new QuoteError(`แพ็กเกจ "${p.name}" ยังไม่ตั้งราคา — ตั้งราคาในหน้าตั้งค่าก่อน`);
      else throw new QuoteError("แพ็กเกจที่เลือกไม่มีในการตั้งค่าแล้ว — เลือกใหม่");
    }
    const pkgLine = main.find((l) => l.pkgId);
    const pkg = pkgLine ? pkgById.get(pkgLine.pkgId) : null;
    optLines = [];
    const usedOpt = new Set();
    for (const l of inOpts) {
      // เซลตั้ง "ฟรี" เองไม่ได้ — รายการที่ทีมตั้งฟรีไว้แล้วคงฟรีต่อ
      const want = Number(l?.inc) === 0 ? 0 : 1;
      if (!l?.catId) {
        const kept = keptCustom(l, oldOpts, usedOpt);
        optLines.push({ ...kept, inc: Number(kept.inc) === 2 ? 2 : want });
        continue;
      }
      const prev = oldOpts.find((o) => o.catId === l.catId);
      const inc = Number(prev?.inc) === 2 ? 2 : want;
      const c = catById.get(l.catId);
      if (!prev && (!c || !catalogFits(c, pkg))) throw new QuoteError("อุปกรณ์เสริมที่เลือกใช้กับแพ็กเกจนี้ไม่ได้");
      if (prev && c && !catalogFits(c, pkg)) throw new QuoteError("อุปกรณ์เสริมที่เลือกใช้กับแพ็กเกจนี้ไม่ได้");
      const base = prev ? { ...prev } : { desc: c.name, unit: c.unit, price: c.price, disc: 0, lock: 1, catId: c.id };
      const qty = c?.perPanel ? pkg?.panels || 0 : Math.round(num(l?.qty, 1, 1000));
      optLines.push({ ...base, qty, inc });
    }
    if (keep) {
      billDisc = Number(keep.billDisc) || 0;
      vat = Number.isFinite(Number(keep.vat)) ? Number(keep.vat) : vat;
      priceMode = keep.priceMode === "inc" ? "inc" : "ex";
      if (Number.isFinite(Number(keep.validDays))) validDays = Number(keep.validDays);
    }
  }
  if (!main.length && !partial) throw new QuoteError("กรุณาเลือกแพ็กเกจอย่างน้อย 1 รายการ");

  // ขนาดระบบของแพ็กเกจหลัก — ใช้กับเงื่อนไขโครงการโซลาร์ภาคประชาชน (เก็บไว้ในใบ ไม่ตามการตั้งค่าที่แก้ทีหลัง)
  const mainPkgLine = main.find((l) => l.pkgId);
  const systemKw = mainPkgLine ? Number(pkgById.get(mainPkgLine.pkgId)?.kw ?? keep?.systemKw) || 0 : 0;
  if (!full) {
    // หมายเหตุตามขนาดระบบ — แก้ใบเดิมที่ขนาดยังกลุ่มเดียวกัน คงหมายเหตุเดิมของใบไว้
    const sameSize = keep && Array.isArray(keep.notes) && isPpsSmall(keep) === isPpsSmall({ systemKw });
    notes = sameSize ? keep.notes : notesFor(settings, systemKw);
  }
  const payMode = q.payMode === "loan" ? "loan" : "cash";
  // กู้ธนาคาร: เลือกธนาคาร → ใช้เลขบัญชีของธนาคารนั้น / เงินสด: บัญชีหลัก
  const lb = payMode === "loan" ? (settings.loanBanks || []).find((b) => b.id === q.loanBank) : null;
  const loanBank = lb ? lb.id : "";
  const sameBank = keep && (keep.payMode || "cash") === payMode && (keep.loanBank || "") === loanBank;
  const bank = sameBank && keep.bank
    ? keep.bank
    : lb && lb.number
      ? { name: lb.name || lb.label, account: lb.account, number: lb.number }
      : payMode === "loan"
        ? { name: "", account: "", number: "" }
        : settings.bank;
  const doc = {
    issueDate,
    acceptDate: isDate(q.acceptDate) ? q.acceptDate : "",
    validDays,
    ref: str(q.ref, 100),
    workType: str(q.workType, 60) || "On-Grid",
    branch: { code: branch.code, name: branch.name },
    customer,
    main,
    opts: optLines,
    priceMode,
    ...(systemKw ? { systemKw } : {}),
    payMode,
    loanText: payMode === "loan" ? str(q.loanText, 300) : "",
    ...(loanBank ? { loanBank, loanBankLabel: lb.label } : {}),
    // มัดจำค่าสำรวจ — ใบใหม่ได้ 5,000 (ใช้จริงเฉพาะเงินสดที่ไม่ใช่ 3–4.99 kWp) / แก้ใบเดิม: คงค่าเดิมของใบ
    ...(keep ? (Number(keep.surveyDep) > 0 ? { surveyDep: Number(keep.surveyDep) } : {}) : { surveyDep: SURVEY_DEPOSIT }),
    billDisc,
    vat,
    notes,
    // สำเนา ณ วันสร้าง — แก้การตั้งค่าทีหลังไม่กระทบใบเก่า
    company: keep?.company || settings.company,
    bank,
  };
  doc.totals = computeTotals(doc);
  if (doc.totals.net < 0) throw new QuoteError("ส่วนลดเกินยอดรวม — ยอดติดลบไม่ได้");
  // ลายเซ็นเดิมอยู่ต่อเฉพาะเมื่อเนื้อหาที่เซ็นรับรองไว้ไม่เปลี่ยน (ชื่อ/ที่อยู่ลูกค้า วันที่ออก วันยืนราคา รายการ ราคา ส่วนลด VAT วิธีชำระ หมายเหตุ)
  const h = sigHash(doc);
  const sig = {};
  for (const role of ["issuer", "approver"]) {
    if (keep?.sig?.[role]?.hash === h) sig[role] = keep.sig[role];
  }
  doc.sig = sig;
  doc.validUntil = addDays(doc.issueDate, doc.validDays);
  return doc;
}

// ลายนิ้วมือของสิ่งที่ลายเซ็นรับรอง
function sigHash(q) {
  const pick = (rows) =>
    (rows || []).map((l) => [l.desc || "", Number(l.qty) || 0, l.unit || "", Number(l.price) || 0, Number(l.disc) || 0, Number(l.inc) || 0]);
  const payload = [
    q.customer?.name || "",
    q.customer?.address || "",
    q.issueDate || "",
    Number(q.validDays) || 0,
    pick(q.main),
    pick(q.opts),
    Number(q.billDisc) || 0,
    Number(q.vat) || 0,
    q.priceMode || "ex",
    q.payMode || "cash",
    ...(q.loanBank ? [q.loanBank] : []),
    ...(Number(q.surveyDep) > 0 ? ["surveyDep", Number(q.surveyDep)] : []),
    (q.notes || []).slice(),
  ];
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 32);
}

function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}

module.exports = { sigHash, buildQuote, QuoteError, formatThaiPhone, formatTaxId, bangkokToday, catalogFits, addDays };
