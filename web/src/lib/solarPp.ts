// โครงการโซลาร์ภาคประชาชน — ข้อมูลที่ลูกค้าส่งมาจากเว็บรัฐ (เลขคำขอ CB-…)
export type SolarPp = {
  pp_ref: string;
  pp_kw: string;
  pp_install: string;
  pp_sell: string;
  pp_loan: string;
  pp_contact_by: string;
  pp_view_until: string; // YYYY-MM-DD
};

export const PP_FIELDS: { key: keyof SolarPp; label: string; placeholder?: string }[] = [
  { key: "pp_ref", label: "เลขคำขอ", placeholder: "CB-XXXXXXXXXX" },
  { key: "pp_kw", label: "ขนาดที่วางแผน (kW)", placeholder: "5" },
  { key: "pp_install", label: "รูปแบบติดตั้ง", placeholder: "บนหลังคา · เมทัลชีท" },
  { key: "pp_sell", label: "ขายไฟส่วนเกิน", placeholder: "ขายไฟ / ไม่ขายไฟ" },
  { key: "pp_loan", label: "สินเชื่อธนาคาร", placeholder: "ขอสินเชื่อ / ไม่ขอ" },
  { key: "pp_contact_by", label: "ต้องติดต่อภายใน", placeholder: "5 ธ.ค. 2569 13:04" },
  { key: "pp_view_until", label: "ดูข้อมูลได้ถึง" },
];

export const emptyPp = (): SolarPp => ({ pp_ref: "", pp_kw: "", pp_install: "", pp_sell: "", pp_loan: "", pp_contact_by: "", pp_view_until: "" });

const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const TH_MONTHS_FULL = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];

// "2 ก.พ. 2570", "2 กุมภาพันธ์ 2570", "02/02/2570", "2027-02-02" → "2027-02-02"
export function parseThaiDate(t: string): string {
  const iso = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  const yr = (y: number) => (y > 2400 ? y - 543 : y < 100 ? y + 1957 : y);
  const pad = (n: number) => String(n).padStart(2, "0");
  const slash = t.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (slash) return `${yr(Number(slash[3]))}-${pad(Number(slash[2]))}-${pad(Number(slash[1]))}`;
  for (let i = 0; i < 12; i++) {
    for (const name of [TH_MONTHS_FULL[i], TH_MONTHS[i], TH_MONTHS[i].replace(/\./g, "")]) {
      const re = new RegExp(`(\\d{1,2})\\s*${name.replace(/\./g, "\\.")}\\s*(\\d{2,4})`);
      const m = t.match(re);
      if (m) return `${yr(Number(m[2]))}-${pad(i + 1)}-${pad(Number(m[1]))}`;
    }
  }
  return "";
}

export function thaiShortDate(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${Number(m[3])} ${TH_MONTHS[Number(m[2]) - 1]} ${Number(m[1]) + 543}`;
}

export function daysLeft(iso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const today = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Bangkok" }));
  today.setHours(0, 0, 0, 0);
  return Math.round((new Date(`${iso}T00:00:00`).getTime() - today.getTime()) / 86400000);
}

// แยกข้อความที่คัดลอกมาจากเว็บโซลาร์ภาคประชาชน — คืนเฉพาะช่องที่หาเจอ
export function parsePpText(text: string): Partial<SolarPp> & { name?: string; phone?: string } {
  const out: Partial<SolarPp> & { name?: string; phone?: string } = {};
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // ค่าหลังป้ายชื่อ: ส่วนท้ายบรรทัดเดียวกัน หรือบรรทัดถัดไป
  const after = (re: RegExp) => {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(re);
      if (!m) continue;
      const rest = lines[i].slice((m.index || 0) + m[0].length).replace(/^[\s:：\-–]+/, "").trim();
      return rest || lines[i + 1] || "";
    }
    return "";
  };

  const ref = text.match(/CB-[A-Z0-9]{6,}/i);
  if (ref) out.pp_ref = ref[0].toUpperCase();

  const kwLine = after(/ขนาด[^\n]*?(ติดตั้ง|ระบบ|ที่วางแผน)?/) || text;
  const kw = kwLine.match(/(\d+(?:\.\d+)?)\s*(kW|kw|KW|กิโลวัตต์)/) || text.match(/(\d+(?:\.\d+)?)\s*(kW|kw|KW|กิโลวัตต์)/);
  if (kw) out.pp_kw = kw[1];

  const install = [/บน(หลังคา|ดาดฟ้า|พื้นดิน|พื้น|โครงสร้าง)/.exec(text)?.[0], /(เมทัลชีท|เมทัลชีต|กระเบื้อง(?:ลอนคู่|ซีแพค|โมเนีย)?|ลอนคู่|ซีแพค|คอนกรีต|ดาดฟ้า)/.exec(text)?.[0]]
    .filter((v, i, a) => v && a.indexOf(v) === i)
    .join(" · ");
  if (install) out.pp_install = install;

  if (/ไม่(ประสงค์|ต้องการ)?\s*ขายไฟ/.test(text)) out.pp_sell = "ไม่ขายไฟ";
  else if (/ขายไฟ/.test(text)) {
    const v = after(/ขายไฟ[^\n:：]*[:：]?/);
    out.pp_sell = /ไม่/.test(v) ? "ไม่ขายไฟ" : "ขายไฟ";
  }

  if (/ไม่(ประสงค์|ต้องการ)?\s*(ขอ)?\s*สินเชื่อ/.test(text)) out.pp_loan = "ไม่ขอสินเชื่อ";
  else if (/สินเชื่อ/.test(text)) {
    const v = after(/สินเชื่อ[^\n:：]*[:：]?/);
    out.pp_loan = /ไม่/.test(v) ? "ไม่ขอสินเชื่อ" : "ขอสินเชื่อ";
  }

  const contact = after(/ติดต่อ(ลูกค้า)?ภายใน/);
  if (contact) out.pp_contact_by = contact.slice(0, 60);

  const until = after(/(ดูข้อมูล(ได้)?(ถึง|จนถึง)|หมดอายุ|สิ้นสุด)/);
  const iso = until && parseThaiDate(until);
  if (iso) out.pp_view_until = iso;

  const phone = text.match(/0\d{1,2}[-\s]?\d{3}[-\s]?\d{3,4}/);
  if (phone) out.phone = phone[0].replace(/[\s-]/g, "");
  const name = after(/^ชื่อ(\s*-?\s*นามสกุล|ผู้ขอ|ผู้ยื่น)?/);
  if (name && !/CB-/i.test(name) && name.length <= 80) out.name = name.replace(/\s+/g, " ");

  return out;
}
