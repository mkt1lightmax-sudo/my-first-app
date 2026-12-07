// แยกเบอร์โทรออกจากข้อความอิสระ เช่น "061-4247176 คุณเจี๊ยบ 089 123 4567"
// → [{ label: "", number: "0614247176" }, { label: "คุณเจี๊ยบ", number: "0891234567" }]
// ข้อความที่อยู่ก่อนเบอร์ (ชื่อผู้ติดต่อ) ติดไปเป็น label ของเบอร์นั้น

export type PhoneEntry = {
  label: string; // ชื่อที่พิมพ์ไว้หน้าเบอร์ (ว่างได้)
  number: string; // ตัวเลขล้วน ใช้กับ tel:
  display: string; // รูปแบบอ่านง่าย
  valid: boolean; // เบอร์ไทย 9–10 หลักขึ้นต้น 0
};

// ตัวเลข 6 หลักขึ้นไป คั่นด้วย - . หรือเว้นวรรคได้ (ขึ้นต้น +66 ได้)
const PHONE_RE = /(?:\+66[\s.-]?)?\d(?:[\s.-]?\d){5,40}/g;

export function formatPhone(digits: string) {
  if (/^0[689]\d{8}$/.test(digits)) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (/^02\d{7}$/.test(digits)) return `${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5)}`;
  if (/^0\d{8}$/.test(digits)) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return digits;
}

export function parsePhones(text: string | null | undefined): PhoneEntry[] {
  if (!text) return [];
  const out: PhoneEntry[] = [];
  let last = 0;
  for (const m of text.matchAll(PHONE_RE)) {
    const label = text
      .slice(last, m.index)
      .replace(/^[\s,/|:;-]+|[\s,/|:;-]+$/g, "")
      .trim();
    last = (m.index ?? 0) + m[0].length;
    splitRun(m[0]).forEach((digits, i) =>
      out.push({ label: i === 0 ? label : "", number: digits, display: formatPhone(digits), valid: /^0\d{8,9}$/.test(digits) })
    );
  }
  return out;
}

// ตัวเลขติดกันที่คั่นด้วยเว้นวรรค อาจเป็นหลายเบอร์ เช่น "0812345678 0898765432"
// → ตัดเป็นเบอร์ใหม่เมื่อครบ 10 หลัก หรือครบ 9 หลักแล้วกลุ่มถัดไปขึ้นต้นด้วย 0
function splitRun(run: string): string[] {
  const intl = run.startsWith("+66");
  const groups = run.replace(/^\+66/, "").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = intl ? "0" : "";
  groups.forEach((g, i) => {
    cur += g.replace(/\D/g, "");
    const next = groups[i + 1];
    if (cur.length >= 10 || (cur.length === 9 && next?.startsWith("0"))) {
      out.push(cur);
      cur = "";
    }
  });
  if (cur) out.push(cur);
  return out;
}
