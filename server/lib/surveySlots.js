// คิวสำรวจหน้างาน: เลือกได้เฉพาะช่องเวลาที่กำหนด งานละ 2 ชม. คิดแยกตามช่างสำรวจ
// - งานสำรวจด้วยกันรับรอบติดกันได้ (2026-12-23) — กฎพักเที่ยง/เดินทางข้างล่างใช้เฉพาะกับงานประเภทอื่น (ติดตั้ง / นำเสนอ)
// - งานที่คร่อมพักเที่ยง (12:00–13:00) เช่น นัด 11:00 จบ 13:00 → พักเที่ยงหลังงาน ช่างว่างอีกทีตอน 14:00
// - เผื่อเดินทาง 1 ชม. ระหว่างงาน (งานจบ 15:00 → งานถัดไปเริ่มได้ 16:00)
// - ช่างแจ้งหยุดได้: ทั้งวัน / ครึ่งเช้า (ก่อน 12:00) / ครึ่งบ่าย (ตั้งแต่ 13:00)
// เวลาทั้งหมดคิดตามเวลาไทย (+07:00)

const SLOT_TIMES = ["09:00", "11:00", "13:00", "15:00"];
const SURVEY_HOURS = 2;
const HOUR = 60 * 60 * 1000;
// เวลาเดินทางระหว่างงาน: งานถัดไปเริ่มได้หลังงานก่อนหน้าจบอย่างน้อย 1 ชม. (แอดมินจองชิดได้ด้วย "เวลาอื่น")
const TRAVEL = HOUR;
const TZ = "+07:00";

const at = (date, hhmm) => new Date(`${date}T${hhmm}:00${TZ}`);
// วันที่ (YYYY-MM-DD) ตามเวลาไทย
const bangkokDate = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
const hhmm = (d) => new Date(d).toLocaleTimeString("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" });
const overlaps = (a, b) => a.start < b.end && b.start < a.end;

// ช่วงเวลาที่ช่างไม่ว่างจากงานหนึ่งงาน — งานสำรวจที่คร่อมพักเที่ยง ต่อเวลาพัก 1 ชม. หลังงาน
function busyInterval({ type, scheduled_start, scheduled_end }) {
  const start = new Date(scheduled_start);
  let end = new Date(scheduled_end);
  if (type === "site_survey") {
    const day = bangkokDate(start);
    if (overlaps({ start, end }, { start: at(day, "12:00"), end: at(day, "13:00") })) end = new Date(end.getTime() + HOUR);
  }
  return { start, end };
}

// ช่วงที่หยุดตามประเภทการลา
function offInterval({ off_date, period }) {
  const day = typeof off_date === "string" ? off_date.slice(0, 10) : bangkokDate(off_date);
  if (period === "morning") return { start: at(day, "00:00"), end: at(day, "12:00") };
  if (period === "afternoon") return { start: at(day, "13:00"), end: new Date(at(day, "00:00").getTime() + 24 * HOUR) };
  return { start: at(day, "00:00"), end: new Date(at(day, "00:00").getTime() + 24 * HOUR) };
}

const PERIOD_LABELS = { full: "หยุดทั้งวัน", morning: "หยุดครึ่งเช้า", afternoon: "หยุดครึ่งบ่าย" };

// ตรวจว่าช่างคนนี้รับงานช่วง [start, end) ได้ไหม — คืนเหตุผลถ้าไม่ว่าง หรือ null ถ้าว่าง
// work = ช่วงทำงานจริง (ใช้เทียบวันหยุด), busy = ช่วงที่กันคิว (รวมพักเที่ยงหลังงาน)
function conflictReason({ work, busy }, appointments, offs) {
  for (const o of offs) {
    if (overlaps(work, offInterval(o))) return PERIOD_LABELS[o.period];
  }
  for (const a of appointments) {
    const survey = a.type === "site_survey";
    const b = survey ? { start: new Date(a.scheduled_start), end: new Date(a.scheduled_end) } : busyInterval(a);
    const withTravel = (x) => ({ start: x.start, end: new Date(x.end.getTime() + TRAVEL) });
    if (survey ? overlaps(work, b) : overlaps(withTravel(busy), withTravel(b))) return `ติดงาน ${hhmm(a.scheduled_start)}–${hhmm(a.scheduled_end)} · ${a.customer_name}`;
  }
  return null;
}

// ช่วงงานสำรวจถ้าเริ่มเวลานี้
function surveyWindow(start, end) {
  const work = { start: new Date(start), end: new Date(end) };
  return { work, busy: busyInterval({ type: "site_survey", scheduled_start: work.start, scheduled_end: work.end }) };
}

function slotWindow(date, time) {
  const start = at(date, time);
  return surveyWindow(start, new Date(start.getTime() + SURVEY_HOURS * HOUR));
}

// เวลาเริ่ม/จบ เป็นช่องคิวมาตรฐานไหม (เริ่มตามช่องที่กำหนด และยาว 2 ชม.)
function isStandardSlot(start, end) {
  const s = new Date(start);
  return SLOT_TIMES.includes(hhmm(s)) && new Date(end).getTime() - s.getTime() === SURVEY_HOURS * HOUR;
}

// เวลาทำงาน 08:00–18:00: เริ่มไม่ก่อน 08:00 และจบไม่เกิน 18:00 (เวลาไทย) — คืนข้อความ error หรือ null
function workHoursError(start, end) {
  if (hhmm(start) < "08:00" || hhmm(start) > "17:30") return "เวลาเริ่มต้องอยู่ระหว่าง 08:00–17:30";
  if (hhmm(end) > "18:00" || hhmm(end) < "08:30") return "เวลาจบต้องอยู่ระหว่าง 08:30–18:00";
  if (new Date(end) <= new Date(start)) return "เวลาสิ้นสุดต้องหลังเวลาเริ่ม";
  return null;
}

module.exports = {
  workHoursError,
  SLOT_TIMES,
  SURVEY_HOURS,
  at,
  bangkokDate,
  slotWindow,
  surveyWindow,
  conflictReason,
  isStandardSlot,
  PERIOD_LABELS,
};
