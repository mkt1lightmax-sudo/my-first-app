import type { Orient } from "./siteSurvey";

// รายการภาพที่ต้องเก็บหน้างาน 16 จุด (รูปสะอาด ไม่มี Time Stamp) — key ต้องตรงกับ SPOTS ใน server/lib/photoSpots.js
// slot = ช่องในภาคผนวก ข ที่ตรงกัน: ถ่ายครั้งเดียว รูปมี Time Stamp ลงช่องนั้นให้ด้วย
export type Spot = { key: string; label: string; orient: Orient; shots: { slot?: string; label?: string }[] };
const at = (key: string, label: string, slot?: string, orient: Orient = "landscape"): Spot => ({ key, label, orient, shots: [{ slot }] });

export const SPOTS: Spot[] = [
  at("houseH", "หน้าบ้านแนวนอน"),
  at("houseV", "หน้าบ้านแนวตั้ง", undefined, "portrait"),
  at("meter", "มิเตอร์ไฟฟ้า (เห็นเลขมิเตอร์)", "meter"),
  at("mainIn", "สายเมนเข้าบ้าน (ชนิด/ขนาด)"),
  at("panel", "ตู้ควบคุมในบ้าน", "box"),
  at("mainPanel", "สายเมนเข้าตู้ (ชนิด/ขนาด)"),
  at("inv", "จุดติด INV. / Combiner", "inv"),
  at("pv", "จุดวางแผงโซลาร์", "roof"),
  at("joint", "จุดเชื่อมต่อ / ตู้ตัดตอน / ตู้ตัดเมน"),
  at("dc", "แนวเดินท่อ PV → Combiner", "dc"),
  at("ac", "แนวเดินท่อ INV. → จุดเชื่อมต่อ", "ac"),
  at("ground", "แท่งกราวด์เดิม + จุดตอกกราวด์เพิ่ม"),
  at("access", "จุดขึ้นทำงาน"),
  at("frame", "หลังคา / แป / โครงสร้าง", "frame"),
  at("exl", "จุดติดตั้งกันย้อน (EXL)", "exl"),
  { key: "water", label: "บันได (ถ้ามี) / จุดต่อน้ำ", orient: "landscape", shots: [{ slot: "ladder", label: "บันได" }, { slot: "water", label: "จุดต่อน้ำ" }] },
];
export const spotLabel = (key: string | null | undefined) => SPOTS.find((s) => s.key === key)?.label;
