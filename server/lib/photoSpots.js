// จุดถ่ายรูปหน้างาน — ต้องตรงกับ SPOTS ใน web/src/lib/photoSpots.ts และ SLOTS ใน web/src/lib/siteSurvey.ts
const SPOTS = ["houseH", "houseV", "meter", "mainIn", "panel", "mainPanel", "inv", "pv", "joint", "dc", "ac", "ground", "access", "frame", "exl", "water"];

// ช่องรูปตามภาคผนวก ข: จำนวนรูปต่อช่อง
const SLOTS = { inv: 2, box: 2, exl: 2, roof: 2, layoutPanel: 1, layoutMdb: 2, frame: 2, dc: 1, ac: 1, ladder: 1, water: 1, meter: 1 };
const OPTIONAL = ["ladder"]; // (ถ้ามี)

// รูปที่ยังขาดในภาคผนวก ข
function slotsMissing(photos) {
  let n = 0;
  for (const [k, count] of Object.entries(SLOTS)) {
    if (OPTIONAL.includes(k)) continue;
    for (let i = 0; i < count; i++) if (!photos?.[k]?.[i]) n++;
  }
  return n;
}

// $1 = คนที่ใช้งาน + คนที่ฝากงานไว้วันนี้ (ใช้คู่กับตาราง appointments ชื่อย่อ a)
const MY_JOB = "(a.assigned_staff_id = ANY($1::int[]) OR a.co_staff_ids && $1::int[])";
const myIds = (staff) => [staff.id, ...(staff.coveringIds || [])];

module.exports = { SPOTS, SLOTS, slotsMissing, MY_JOB, myIds };
