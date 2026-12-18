// การตั้งค่าใบเสนอราคา (บริษัท ธนาคาร สาขา ค่าเริ่มต้น แพ็กเกจ อุปกรณ์เสริม หมายเหตุ)
// เก็บใน app_settings key = 'quote_settings' — ห้ามใส่ราคาไว้ในโค้ด (repo เป็นสาธารณะ)
const { query } = require("../db/pool");

const KEY = "quote_settings";
const LIMITS = { branches: 30, packages: 50, catalog: 100, notes: 60 };

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
};
const id = (v, fallback) => (typeof v === "string" && /^[a-z0-9_-]{1,20}$/i.test(v) ? v : fallback);

class SettingsError extends Error {}

// ตรวจ + จัดรูปข้อมูลก่อนบันทึก (ปลอดภัยแม้ส่งข้อมูลแปลกมา)
const LOAN_BANKS = [
  ["baac", "ธ.ก.ส."],
  ["ghb", "ธอส."],
  ["gsb", "ออมสิน"],
];

function normalize(input) {
  const s = input && typeof input === "object" ? input : {};
  const c = s.company || {};
  const b = s.bank || {};
  const d = s.defaults || {};

  const branches = (Array.isArray(s.branches) ? s.branches : [])
    .slice(0, LIMITS.branches)
    .map((x) => ({ code: str(x?.code, 5), name: str(x?.name, 80) }))
    .filter((x) => x.code || x.name);
  if (!branches.length) throw new SettingsError("ต้องมีสาขาอย่างน้อย 1 สาขา");
  for (const br of branches) {
    if (!/^\d{5}$/.test(br.code)) throw new SettingsError(`รหัสสาขา "${br.code}" ต้องเป็นตัวเลข 5 หลัก`);
    if (!br.name) throw new SettingsError(`สาขา ${br.code} ยังไม่มีชื่อ`);
  }
  if (new Set(branches.map((x) => x.code)).size !== branches.length) throw new SettingsError("รหัสสาขาซ้ำกัน");

  const packages = (Array.isArray(s.packages) ? s.packages : []).slice(0, LIMITS.packages).map((p, i) => ({
    id: id(p?.id, `p${i + 1}`),
    name: str(p?.name, 200),
    unit: str(p?.unit, 20) || "ชุด",
    price: num(p?.price, 0, 100000000),
    panels: Math.round(num(p?.panels, 0, 1000)),
    phase: Number(p?.phase) === 3 ? 3 : 1,
    brand: str(p?.brand, 40),
    kw: num(p?.kw, 0, 10000),
    desc: str(p?.desc, 4000),
  }));
  const catalog = (Array.isArray(s.catalog) ? s.catalog : []).slice(0, LIMITS.catalog).map((x, i) => ({
    id: id(x?.id, `c${i + 1}`),
    name: str(x?.name, 300),
    unit: str(x?.unit, 20) || "ชุด",
    price: num(x?.price, 0, 100000000),
    perPanel: x?.perPanel ? 1 : 0, // จำนวน = จำนวนแผงของแพ็กเกจ
    kw: num(x?.kw, 0, 10000), // 0 = แสดงทุกขนาดระบบ
    brand: str(x?.brand, 40), // ว่าง = ใช้ได้ทุกยี่ห้อ
  }));
  for (const list of [packages, catalog]) {
    if (new Set(list.map((x) => x.id)).size !== list.length) throw new SettingsError("รหัสรายการซ้ำกัน");
  }

  return {
    company: {
      name: str(c.name, 200),
      taxId: str(c.taxId, 20),
      address: str(c.address, 400),
      phone: str(c.phone, 40),
      line: str(c.line, 40),
      email: str(c.email, 120),
      web: str(c.web, 120),
    },
    bank: { name: str(b.name, 80), account: str(b.account, 200), number: str(b.number, 40) },
    // บัญชีสำหรับลูกค้ากู้ธนาคาร (เลือกในใบเสนอราคา) — ธนาคารคงที่ 3 แห่ง
    loanBanks: LOAN_BANKS.map(([id, label]) => {
      const x = (Array.isArray(s.loanBanks) ? s.loanBanks : []).find((v) => v && v.id === id) || {};
      return { id, label, name: str(x.name, 120), account: str(x.account, 200), number: str(x.number, 40) };
    }),
    defaults: {
      vat: num(d.vat ?? 7, 0, 30),
      validDays: Math.round(num(d.validDays ?? 30, 0, 365)),
    },
    branches,
    packages,
    catalog,
    notes: cleanNotes(s.notes),
    // หมายเหตุชุดระบบ 3–4.99 kW (โครงการโซลาร์ภาคประชาชน) — ว่าง = ใช้ชุดหลัก
    notesSmall: cleanNotes(s.notesSmall),
  };
}

function cleanNotes(arr) {
  return (Array.isArray(arr) ? arr : [])
    .slice(0, LIMITS.notes)
    .map((n) => (typeof n === "string" ? n.replace(/\s+$/, "").slice(0, 1000) : ""))
    .filter((n) => n.trim());
}

async function load() {
  const r = await query("SELECT value, updated_at FROM app_settings WHERE key = $1", [KEY]);
  if (!r.rows[0]) return { settings: null, updatedAt: null };
  const settings = r.rows[0].value;
  if (!Array.isArray(settings.loanBanks)) settings.loanBanks = normalize(settings).loanBanks; // ตั้งค่าเก่าก่อนมีช่องนี้
  return { settings, updatedAt: r.rows[0].updated_at };
}

async function save(input) {
  const value = normalize(input);
  const r = await query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
     RETURNING value, updated_at`,
    [KEY, JSON.stringify(value)]
  );
  return { settings: r.rows[0].value, updatedAt: r.rows[0].updated_at };
}

module.exports = { load, save, normalize, SettingsError, KEY };
