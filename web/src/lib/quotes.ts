// ใบเสนอราคา — ชนิดข้อมูล + คำนวณยอด (สำเนาของ server/lib/quoteCalc.js ใช้แสดงผลทันที เซิร์ฟเวอร์คำนวณซ้ำตอนบันทึก)

export type Pkg = { id: string; name: string; unit: string; price: number; panels: number; phase: 1 | 3; brand: string; kw: number; desc: string };
export type Cat = { id: string; name: string; unit: string; price: number; perPanel: 0 | 1; kw: number; brand?: string };
export type QuoteSettings = {
  company: { name: string; taxId: string; address: string; phone: string; line: string; email: string; web: string };
  bank: { name: string; account: string; number: string };
  loanBanks?: LoanBank[];
  defaults: { vat: number; validDays: number };
  branches: { code: string; name: string }[];
  packages: Pkg[];
  catalog: Cat[];
  notes: string[];
  notesSmall?: string[]; // หมายเหตุชุดระบบ 3–4.99 kW (ว่าง = ใช้ชุดหลัก)
};

export type LoanBank = { id: string; label: string; name: string; account: string; number: string };

export type Line = {
  desc: string;
  qty: number;
  unit: string;
  price: number;
  disc: number;
  inc: 0 | 1 | 2; // อุปกรณ์เสริม: 1 รวมในยอด, 0 ไม่รวม, 2 ฟรี (แสดงมูลค่า ไม่นับยอด)
  lock?: 0 | 1;
  pkgId?: string;
  catId?: string;
};

export type Customer = { name: string; phone: string; address: string; email: string; taxId: string; regNo: string; project: string; sales: string };

export type QuoteData = {
  issueDate: string;
  acceptDate?: string;
  validDays: number;
  validUntil?: string;
  ref: string;
  workType: string;
  branch: { code: string; name: string };
  customer: Customer;
  main: Line[];
  opts: Line[];
  priceMode: "ex" | "inc";
  payMode: "cash" | "loan";
  loanText: string;
  systemKw?: number; // ขนาดระบบของแพ็กเกจหลัก (โครงการโซลาร์ภาคประชาชน 3–4.99 kWp)
  loanBank?: string; // ธนาคารที่ลูกค้ากู้ (baac / ghb / gsb)
  loanBankLabel?: string;
  surveyDep?: number; // มัดจำค่าสำรวจ — หักออกจากงวดสุดท้าย (เงินสด, ไม่ใช่ 3–4.99 kWp)
  billDisc: number;
  vat: number;
  notes: string[];
  company?: QuoteSettings["company"];
  bank?: QuoteSettings["bank"];
  totals?: Totals;
  sig?: { issuer?: QuoteSig; approver?: QuoteSig };
};
export type QuoteSig = { img: string; by: string; uid?: number; at: string; hash?: string };

export type QuoteStatus = "draft" | "sent" | "deposit" | "won" | "lost";
export const QUOTE_STATUSES: QuoteStatus[] = ["draft", "sent", "deposit", "won", "lost"];
export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: "ร่าง",
  sent: "ส่งลูกค้าแล้ว",
  deposit: "มัดจำแล้ว",
  won: "ลูกค้าตกลง",
  lost: "ไม่สำเร็จ",
};
export const QUOTE_STATUS_STYLES: Record<QuoteStatus, string> = {
  draft: "bg-gray-100 text-gray-700",
  sent: "bg-blue-100 text-blue-700",
  deposit: "bg-amber-100 text-amber-800",
  won: "bg-green-100 text-green-700",
  lost: "bg-red-100 text-red-700",
};

export type QuoteRow = {
  id: number;
  docNo: string | null; // null = ร่างที่ข้อมูลยังไม่ครบ (ยังไม่ออกเลข)
  missing?: string[]; // ร่างที่ยังไม่ครบ: ขาดอะไรบ้าง เช่น ["เบอร์โทร"]
  status: QuoteStatus;
  surveyId: number | null;
  branchCode: string;
  issueDate: string;
  customerName: string;
  total: number;
  payable: number;
  depositAmount: number | null;
  depositDate: string | null;
  createdBy: number | null;
  createdByName: string | null;
  updatedByName?: string | null;
  createdAt: string;
  updatedAt: string;
  data?: QuoteData;
  project?: string;
  regNo?: string;
  phone?: string;
  sales?: string;
  canEdit: boolean;
};

export type Totals = {
  subMain: number;
  subOpt: number;
  gross: number;
  net: number;
  base: number;
  vat: number;
  total: number;
  payable: number;
  installments: { label: string; amount: number; head?: string; sub?: string; note?: string }[];
  words: string;
};

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
export const lineAmount = (l: Line) => r2((Number(l.qty) || 0) * (Number(l.price) || 0) - (Number(l.disc) || 0));

// โครงการโซลาร์ภาคประชาชน (สำเนาของ server/lib/quoteCalc.js)
const PPS_MAX = 75000;
const PPS_DEPOSIT = 1000;
export const isPpsSmall = (q: { systemKw?: number }) => Number(q.systemKw) >= 3 && Number(q.systemKw) < 5;
// หมายเหตุที่ใช้กับใบตามขนาดระบบ (ตรงกับฝั่ง server)
export const notesFor = (s: Pick<QuoteSettings, "notes" | "notesSmall">, kw?: number) =>
  isPpsSmall({ systemKw: kw }) && s.notesSmall?.length ? s.notesSmall : s.notes;
function ppsInstallments(total: number): Totals["installments"] {
  const gov = r2(Math.min(total, PPS_MAX));
  const rest = r2(total - gov - PPS_DEPOSIT);
  const end =
    rest >= 0
      ? { label: "ชำระส่วนที่เกินเงินสนับสนุน เมื่อติดตั้งเสร็จ", head: "ติดตั้งเสร็จ", sub: "ชำระส่วนที่เกินเงินสนับสนุน", amount: rest }
      : { label: "คืนมัดจำให้ลูกค้า เมื่อติดตั้งเสร็จ", head: "ติดตั้งเสร็จ", sub: "คืนมัดจำให้ลูกค้า", amount: r2(-rest) };
  return [
    { label: "มัดจำจองสิทธิ์ เมื่อตกลงใช้บริการ", head: "มัดจำจองสิทธิ์", sub: "เมื่อตกลงใช้บริการ", amount: PPS_DEPOSIT },
    end,
    { label: "เงินสนับสนุนจากภาครัฐ (ภาครัฐจ่ายให้บริษัทฯ)", head: "ภาครัฐจ่าย", sub: "เงินสนับสนุนโครงการโซลาร์ภาคประชาชน", amount: gov },
  ];
}

export function computeTotals(q: Pick<QuoteData, "main" | "opts" | "billDisc" | "vat" | "priceMode" | "payMode" | "systemKw" | "surveyDep">): Totals {
  const subMain = r2(q.main.reduce((s, l) => s + lineAmount(l), 0));
  const subOpt = r2(q.opts.filter((l) => Number(l.inc) === 1).reduce((s, l) => s + lineAmount(l), 0));
  const gross = r2(subMain + subOpt);
  const net = r2(gross - (Number(q.billDisc) || 0));
  const rate = (Number(q.vat) || 0) / 100;
  let base: number;
  let vat: number;
  if (q.priceMode === "inc") {
    base = r2(net / (1 + rate));
    vat = r2(net - base);
  } else {
    base = net;
    vat = r2(base * rate);
  }
  const total = r2(base + vat);
  let installments: Totals["installments"] = [];
  if (q.payMode !== "loan" && isPpsSmall(q)) installments = ppsInstallments(total);
  else if (q.payMode !== "loan") {
    const first = Math.round(total * 0.3);
    const last = r2(total - first * 2);
    const dep = Number(q.surveyDep) > 0 ? Number(q.surveyDep) : 0;
    if (dep && last >= dep) {
      const depText = dep.toLocaleString("en-US");
      installments = [
        { label: "มัดจำค่าสำรวจ ก่อนเข้าสำรวจหน้างาน", head: "มัดจำค่าสำรวจ", sub: "ก่อนเข้าสำรวจ", amount: dep },
        { label: "งวดที่ 1 (30%) เมื่อตกลงใช้บริการ", head: "งวดที่ 1", sub: "ตกลงใช้บริการ 30%", amount: first },
        { label: "งวดที่ 2 (30%) เมื่อเข้าติดตั้งระบบ", head: "งวดที่ 2", sub: "เข้าติดตั้ง 30%", amount: first },
        {
          label: `งวดที่ 3 (40%) เมื่อติดตั้งเสร็จ (หักมัดจำค่าสำรวจ ${depText})`,
          head: "งวดที่ 3 *",
          sub: "ติดตั้งเสร็จ 40%",
          note: `* งวดที่ 3 หักมัดจำค่าสำรวจ ${depText} บาทแล้ว`,
          amount: r2(last - dep),
        },
      ];
    } else
      installments = [
        { label: "งวดที่ 1 (30%) เมื่อตกลงใช้บริการ", amount: first },
        { label: "งวดที่ 2 (30%) เมื่อเข้าติดตั้งระบบ", amount: first },
        { label: "งวดที่ 3 (40%) เมื่อติดตั้งเสร็จ", amount: last },
      ];
  }
  return { subMain, subOpt, gross, net, base, vat, total, payable: total, installments, words: bahtText(total) };
}

const DIGITS = ["", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"];
const PLACES = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"];
function readInt(n: number): string {
  if (n === 0) return "";
  if (n >= 1000000) return readInt(Math.floor(n / 1000000)) + "ล้าน" + readInt(n % 1000000);
  const s = String(n);
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const d = Number(s[i]);
    const place = s.length - i - 1;
    if (d === 0) continue;
    if (place === 0 && d === 1 && s.length > 1) out += "เอ็ด";
    else if (place === 1 && d === 2) out += "ยี่";
    else if (!(place === 1 && d === 1)) out += DIGITS[d];
    out += PLACES[place];
  }
  return out;
}
export function bahtText(amount: number) {
  const v = r2(Math.abs(amount));
  const b = Math.floor(v);
  const satang = Math.round((v - b) * 100);
  if (b === 0 && satang === 0) return "ศูนย์บาทถ้วน";
  return (amount < 0 ? "ลบ" : "") + (b ? readInt(b) + "บาท" : "") + (satang ? readInt(satang) + "สตางค์" : "ถ้วน");
}

export const baht = (n: number) => (Number(n) || 0).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const bahtShort = (n: number) => (Number(n) || 0).toLocaleString("th-TH", { maximumFractionDigits: 2 });

// เบอร์ไทย 9-10 หลักขึ้นต้น 0 (รับ +66) → 081-234-5678 ; ไม่ถูกต้อง = null
export function formatThaiPhone(raw: string): string | null {
  let d = String(raw || "").replace(/[^\d+]/g, "");
  if (d.startsWith("+66")) d = "0" + d.slice(3);
  else if (d.startsWith("66") && d.length >= 11) d = "0" + d.slice(2);
  d = d.replace(/\D/g, "");
  if (!/^0\d{8,9}$/.test(d)) return null;
  return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
}
export function formatTaxId(raw: string): string | null {
  const d = String(raw || "").replace(/\D/g, "");
  if (d.length !== 13) return null;
  return `${d[0]}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d[12]}`;
}

export function thaiDate(iso: string | null | undefined) {
  if (!iso) return "-";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
}

export function addDays(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}

export function bangkokToday() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

// อุปกรณ์เสริมใช้กับแพ็กเกจนี้ได้ไหม (kw = 0 ใช้ได้ทุกขนาด)
export const catalogFits = (c: Cat, pkg: Pkg | null | undefined) =>
  (!c.kw || (!!pkg && Number(pkg.kw) === Number(c.kw))) && (!c.brand || (!!pkg && pkg.brand === c.brand));

export function packageLine(p: Pkg): Line {
  return { desc: p.desc ? `${p.name}\n${p.desc}` : p.name, qty: 1, unit: p.unit, price: p.price, disc: 0, inc: 1, lock: 1, pkgId: p.id };
}
