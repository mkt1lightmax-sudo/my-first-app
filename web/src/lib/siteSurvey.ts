// งานสำรวจหน้างาน ตามภาคผนวก ข คู่มือโครงการโซลาร์ภาคประชาชน — ช่องรูป, ประทับเวลา (Time Stamp), ตำแหน่ง GPS

export type SlotDef = { key: string; label: string; count: number; optional?: boolean; drawing?: boolean };

// ต้องตรงกับ SLOTS ใน server/lib/photoSpots.js — เรียงตามหน้ารูปในแบบฟอร์ม
export const SLOTS: SlotDef[] = [
  { key: "inv", label: "บริเวณจุดติดตั้งอินเวอร์เตอร์", count: 2 },
  { key: "box", label: "ตู้ไฟฟ้า (เดิม)", count: 2 },
  { key: "exl", label: "จุดติดตั้งกันย้อน (EXL)", count: 2 },
  { key: "roof", label: "ภาพถ่ายบริเวณจุดวางแผงเซลล์แสงอาทิตย์", count: 2 },
  { key: "layoutPanel", label: "Layout ระบุตำแหน่งแผงเซลล์แสงอาทิตย์ จุดติดตั้งอินเวอร์เตอร์ และอื่น ๆ", count: 1, drawing: true },
  { key: "layoutMdb", label: "Layout ระบุผังการเชื่อมต่อ MDB, TR และมิเตอร์ (เดิม)", count: 2, drawing: true },
  { key: "frame", label: "โครงสร้างหลังคา", count: 2 },
  { key: "dc", label: "แนวเดินราง DC", count: 1 },
  { key: "ac", label: "แนวเดินราง AC", count: 1 },
  { key: "ladder", label: "บริเวณติดตั้งบันได (ถ้ามี)", count: 1, optional: true },
  { key: "water", label: "บริเวณติดตั้งจุดเชื่อมต่อน้ำ", count: 1 },
  { key: "meter", label: "มิเตอร์ไฟฟ้าของการไฟฟ้า (เห็นเลขที่มิเตอร์ชัดเจน)", count: 1 },
];

export type SitePhoto = { path: string; at: string; lat: number | null; lng: number | null; by?: string };
export type SitePhotos = Record<string, (SitePhoto | null)[]>;
export type SiteSig = { img: string; name: string; license?: string; at: string };
export type SiteJob = {
  id: number;
  status: "draft" | "done";
  survey_id: number | null;
  data: Record<string, string | undefined>;
  photos: SitePhotos;
  sig: { owner?: SiteSig; engineer?: SiteSig };
  created_at: string;
  updated_at: string;
};
export type Engineer = { id: string; name: string; license: string };
export type SiteSettings = { utility: "pea" | "mea"; vendorNo: string; engineers: Engineer[]; company?: { name?: string; phone?: string; address?: string } };

export const photoUrl = (p: SitePhoto) => `/api/site-surveys/photo?p=${encodeURIComponent(p.path)}`;

export function requiredMissing(photos: SitePhotos) {
  let missing = 0;
  for (const s of SLOTS) if (!s.optional) for (let i = 0; i < s.count; i++) if (!photos[s.key]?.[i]) missing++;
  return missing;
}

// ---- GPS ----
export type Fix = { lat: number; lng: number; acc: number } | null;
export function getFix(timeoutMs = 8000): Promise<Fix> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 }
    );
  });
}

// ---- ประทับเวลาบนรูป (แบบ Timemark) ----
const TH_DAYS = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
const TH_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
export function thaiDateShort(d: Date) {
  return `${d.getDate()} ${TH_MONTHS[d.getMonth()]} ${d.getFullYear() + 543} · ${TH_DAYS[d.getDay()]}`;
}

// แนวรูปที่ต้องถ่าย (ไม่กำหนด = แนวไหนก็ได้)
export type Orient = "landscape" | "portrait";
export const ORIENT_LABEL: Record<Orient, string> = { landscape: "แนวนอน", portrait: "แนวตั้ง" };
export const wrongOrient = (w: number, h: number, orient?: Orient) => (orient === "landscape" && h > w) || (orient === "portrait" && w > h);

// tag = คำนำหน้าบรรทัดล่างสุด เช่น "สำรวจ"
export type StampInfo = { at: Date; fix: Fix; address: string; customer: string; staff: string; tag?: string; gpsText?: string };

// วาดแถบเวลา — ใช้ตัวเดียวกันทั้งบนจอกล้องและบนรูปที่บันทึก จึงเห็นตรงกันเสมอ
export function drawStamp(g: CanvasRenderingContext2D, w: number, h: number, info: StampInfo) {
  const u = w > h ? w / 400 : w / 300; // หน่วยอ้างอิง (แนวตั้งแคบกว่า ตัวหนังสือจึงใหญ่ขึ้นตามสัดส่วน)
  const font = (px: number, bold = false) => `${bold ? "700 " : ""}${Math.round(px * u)}px "Noto Sans Thai", Tahoma, sans-serif`;
  const bandH = 92 * u;
  g.fillStyle = "rgba(0,0,0,0.42)";
  g.fillRect(0, h - bandH, w, bandH);
  const x = 12 * u;
  const hhmm = info.at.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", hour12: false });
  g.fillStyle = "#fff";
  g.textBaseline = "alphabetic";
  g.font = font(30, true);
  g.fillText(hhmm, x, h - bandH + 37 * u);
  const tw = g.measureText(hhmm).width;
  g.fillStyle = "#f5b800";
  g.fillRect(x + tw + 8 * u, h - bandH + 12 * u, 3 * u, 30 * u);
  g.fillStyle = "#fff";
  const x2 = x + tw + 18 * u;
  g.font = font(13);
  g.fillText(thaiDateShort(info.at), x2, h - bandH + 25 * u);
  g.font = font(11);
  g.fillText(info.fix ? `${info.fix.lat.toFixed(6)}, ${info.fix.lng.toFixed(6)}` : info.gpsText || "ไม่มีพิกัด GPS", x2, h - bandH + 41 * u);
  g.font = font(12);
  g.fillText(fit(g, info.address || "-", w - 2 * x), x, h - bandH + 62 * u);
  g.fillStyle = "#ddd";
  g.font = font(11);
  g.fillText(fit(g, [info.tag, info.customer, info.staff, "LIGHTMAX SOLAR"].filter(Boolean).join(" · "), w - 2 * x), x, h - bandH + 80 * u);
}

export const PHOTO_MAX = 1600;
export const toJpeg = (c: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("แปลงรูปไม่สำเร็จ"))), "image/jpeg", 0.82));

export async function stampPhoto(file: File, info: StampInfo | null, orient?: Orient): Promise<Blob> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  if (orient && wrongOrient(bmp.width, bmp.height, orient)) {
    bmp.close();
    throw new Error(`ต้องถ่ายรูป${ORIENT_LABEL[orient]} — หมุนมือถือแล้วถ่ายใหม่`);
  }
  const k = Math.min(1, PHOTO_MAX / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  const g = c.getContext("2d")!;
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  if (info) {
    await document.fonts?.ready;
    drawStamp(g, c.width, c.height, info);
  }
  return toJpeg(c);
}

function fit(g: CanvasRenderingContext2D, text: string, max: number) {
  if (g.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && g.measureText(t + "…").width > max) t = t.slice(0, -1);
  return t + "…";
}

export async function uploadPhoto(jobId: number, slot: string, idx: number, blob: Blob, at: Date, fix: Fix): Promise<SitePhotos> {
  const q = new URLSearchParams({ slot, idx: String(idx), at: at.toISOString() });
  if (fix) {
    q.set("lat", String(fix.lat));
    q.set("lng", String(fix.lng));
  }
  const res = await fetch(`/api/site-surveys/${jobId}/photos?${q}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": blob.type || "image/jpeg" },
    body: blob,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || "อัปโหลดรูปไม่สำเร็จ");
  return data.photos;
}
