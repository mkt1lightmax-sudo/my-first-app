// คำนวณยอดใบเสนอราคา — ใช้ทั้งเซิร์ฟเวอร์ (คำนวณใหม่ทุกครั้งที่บันทึก) และหน้าเว็บ (สำเนาใน web/src/lib/quoteCalc.ts)
// กติกาตามระบบเดิม (app-spec ข้อ 4):
// 1) มูลค่ารายการ = qty × price − disc
// 2) subMain = ผลรวม main, subOpt = ผลรวม opts ที่ inc = 1
// 3) gross = subMain + subOpt, net = gross − billDisc
// 4) ex: base = net, vat = base × rate / inc: base = net / (1 + rate), vat = net − base
// 5) total = base + vat = ยอดชำระสุทธิ
// 6) เงินสด 3 งวด 30/30/40: งวด 1 = ปัดเป็นบาทเต็มของ 30%, งวด 2 เท่ากัน, งวด 3 = ที่เหลือ
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function lineAmount(l) {
  return r2((Number(l.qty) || 0) * (Number(l.price) || 0) - (Number(l.disc) || 0));
}

// โครงการโซลาร์ภาคประชาชน: เงินสนับสนุนตามที่จ่ายจริง รายละไม่เกิน 75,000 บาท
// ระบบ 3–4.99 kWp จ่ายเงินสด: ลูกค้าจ่ายเฉพาะส่วนที่เกินเงินสนับสนุน บริษัทฯ รอรับเงินจากภาครัฐ
// มัดจำจองสิทธิ์ 1,000 บาท — ถ้ามีส่วนเกิน หักจากส่วนเกิน / ถ้าไม่มี คืนให้ลูกค้าเมื่อติดตั้งเสร็จ
const PPS_MAX = 75000;
const PPS_DEPOSIT = 1000;
const SURVEY_DEPOSIT = 5000;
const isPpsSmall = (q) => Number(q.systemKw) >= 3 && Number(q.systemKw) < 5;
// มัดจำค่าสำรวจ (ใบเงินสดที่ไม่ใช่ 3–4.99 kWp): q.surveyDep จ่ายก่อนเข้าสำรวจ แล้วหักออกจากงวดสุดท้าย — เฉพาะใบที่ตั้งไว้
function ppsInstallments(total) {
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

function computeTotals(q) {
  const subMain = r2((q.main || []).reduce((s, l) => s + lineAmount(l), 0));
  const subOpt = r2((q.opts || []).filter((l) => Number(l.inc) === 1).reduce((s, l) => s + lineAmount(l), 0));
  const gross = r2(subMain + subOpt);
  const net = r2(gross - (Number(q.billDisc) || 0));
  const rate = (Number(q.vat) || 0) / 100;
  let base;
  let vatAmt;
  if (q.priceMode === "inc") {
    base = r2(net / (1 + rate));
    vatAmt = r2(net - base);
  } else {
    base = net;
    vatAmt = r2(base * rate);
  }
  const total = r2(base + vatAmt);
  let installments = [];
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
  return { subMain, subOpt, gross, net, base, vat: vatAmt, total, payable: total, installments, words: bahtText(total) };
}

// ตัวอักษรบาทถ้วน เช่น 294250 → "สองแสนเก้าหมื่นสี่พันสองร้อยห้าสิบบาทถ้วน"
const DIGITS = ["", "หนึ่ง", "สอง", "สาม", "สี่", "ห้า", "หก", "เจ็ด", "แปด", "เก้า"];
const PLACES = ["", "สิบ", "ร้อย", "พัน", "หมื่น", "แสน"];
function readInt(n) {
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
    else if (place === 1 && d === 1) out += "";
    else out += DIGITS[d];
    out += PLACES[place];
  }
  return out;
}
function bahtText(amount) {
  const v = r2(Math.abs(amount));
  const bahtPart = Math.floor(v);
  const satang = Math.round((v - bahtPart) * 100);
  if (bahtPart === 0 && satang === 0) return "ศูนย์บาทถ้วน";
  const neg = amount < 0 ? "ลบ" : "";
  const b = bahtPart ? readInt(bahtPart) + "บาท" : "";
  return neg + b + (satang ? readInt(satang) + "สตางค์" : "ถ้วน");
}

// หมายเหตุที่ใช้กับใบ: ระบบ 3–4.99 kW ใช้ชุด notesSmall (ถ้าตั้งไว้) นอกนั้นใช้ชุดหลัก
const notesFor = (settings, kw) =>
  isPpsSmall({ systemKw: kw }) && Array.isArray(settings.notesSmall) && settings.notesSmall.length ? settings.notesSmall : settings.notes;

module.exports = { SURVEY_DEPOSIT, computeTotals, lineAmount, bahtText, r2, isPpsSmall, notesFor };
