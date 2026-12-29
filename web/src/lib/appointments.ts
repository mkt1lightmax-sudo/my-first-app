export const APPOINTMENT_TYPES = ["site_survey", "presentation", "installation"] as const;
export type AppointmentType = (typeof APPOINTMENT_TYPES)[number];
export const APPOINTMENT_TYPE_LABELS: Record<AppointmentType, string> = {
  site_survey: "สำรวจหน้างาน",
  presentation: "นำเสนองาน",
  installation: "ติดตั้ง",
};

export const APPOINTMENT_STATUSES = ["scheduled", "completed", "cancelled", "rescheduled"] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  scheduled: "นัดหมายแล้ว",
  completed: "เสร็จสิ้น",
  cancelled: "ยกเลิก",
  rescheduled: "เลื่อนนัด",
};

export const APPOINTMENT_STATUS_COLORS: Record<AppointmentStatus, string> = {
  scheduled: "bg-brand-navy/10 text-brand-navy",
  completed: "bg-green-100 text-green-700",
  cancelled: "bg-gray-100 text-gray-500",
  rescheduled: "bg-amber-100 text-amber-700",
};

// งานเกี่ยวกับ — โซลาร์เป็นค่าเริ่มต้น ไม่ต้องเขียนต่อท้ายป้าย
export const DEFAULT_CATEGORY = "โซลาร์";
export const typeLabelWithCategory = (type: AppointmentType, category?: string | null) =>
  APPOINTMENT_TYPE_LABELS[type] + (category && category !== DEFAULT_CATEGORY ? ` · ${category}` : "");

export type Appointment = {
  id: number;
  type: AppointmentType;
  category?: string;
  survey_id: number | null;
  customer_name: string;
  customer_phone: string | null;
  customer_address: string | null;
  map_url?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  survey_latitude?: number | null; // ตำแหน่งของลูกค้าที่ผูกไว้
  survey_longitude?: number | null;
  survey_map_url?: string | null;
  cover_name?: string | null; // คนที่รับฝากงานแทนผู้รับผิดชอบ (ผู้รับผิดชอบหยุดวันนั้น)
  closed_by_name?: string | null; // ใครปิดงาน (เสร็จสิ้น / ยกเลิก)
  closed_at?: string | null;
  customer_code?: string | null; // รหัสลูกค้า (ถ้างานผูกกับลูกค้า)
  sales_name?: string | null; // เซลที่ดูแลลูกค้า
  survey_fee?: string | number | null; // ค่าสำรวจ (บาท)
  survey_fee_paid?: boolean;
  survey_fee_note?: string | null;
  survey_fee_paid_at?: string | null;
  survey_fee_paid_by_name?: string | null;
  scheduled_start: string;
  scheduled_end: string;
  assigned_staff_id: number | null;
  assigned_staff_name: string | null;
  co_staff?: { id: number; name: string; cover_name: string | null }[]; // ผู้สำรวจที่ไปด้วยกัน (นอกจากคนแรก)
  photo_count?: number; // รูปหน้างานของนัดนี้
  status: AppointmentStatus;
  notes: string | null;
};

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" });
}

export function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
}

export function dateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// สีประจำประเภทงาน — โทนอ่อน สุภาพ ไม่ฉูดฉาด (ใช้ในปฏิทินและรายการงาน)
export const APPOINTMENT_TYPE_STYLES: Record<AppointmentType, { dot: string; bar: string; badge: string }> = {
  site_survey: { dot: "bg-[#8B76AE]", bar: "border-l-[#8B76AE]", badge: "bg-[#E6DFF0] text-[#4E3A6E] font-medium" },
  presentation: { dot: "bg-[#B8935A]", bar: "border-l-[#B8935A]", badge: "bg-[#EFE2C8] text-[#5E4A26] font-medium" },
  installation: { dot: "bg-[#5E8C6F]", bar: "border-l-[#5E8C6F]", badge: "bg-[#D6E8DC] text-[#2F5640] font-medium" },
};

// คิวสำรวจ (จาก /appointments/survey-slots)
export type SurveySlot = {
  time: string;
  start: string;
  end: string;
  free: { id: number; name: string }[];
  busy: { id: number; name: string; reason: string }[];
};

// วันหยุดพนักงาน
export type TimeOffPeriod = "full" | "morning" | "afternoon";
export const TIME_OFF_LABELS: Record<TimeOffPeriod, string> = {
  full: "ทั้งวัน",
  morning: "ครึ่งเช้า",
  afternoon: "ครึ่งบ่าย",
};
export type TimeOff = {
  id: number;
  staff_id: number;
  staff_name?: string;
  off_date: string;
  period: TimeOffPeriod;
  note: string | null;
  cover_staff_id?: number | null; // ฝากงานให้ใคร
  cover_name?: string | null;
};

// ชื่อเรียกคนที่ได้รับมอบหมาย ตามประเภทงาน
export const ASSIGNEE_LABELS: Record<AppointmentType, string> = {
  site_survey: "ผู้สำรวจ",
  presentation: "ผู้นำเสนอ",
  installation: "ช่าง",
};

// งานนี้มีคนนี้ไปด้วยไหม (คนแรก หรือผู้สำรวจที่ไปด้วยกัน)
export function isAssignedTo(a: Appointment, staffId: number | undefined) {
  return staffId != null && (a.assigned_staff_id === staffId || Boolean(a.co_staff?.some((s) => s.id === staffId)));
}

// ป้ายรูปหน้างาน: มีกี่รูป / ถึงเวลานัดแล้วยังไม่มีรูป (นับตั้งแต่วันที่เริ่มมีปุ่มถ่ายรูปในนัด งานเก่าไม่ขึ้น)
const PHOTOS_SINCE = new Date("2026-12-30T00:00:00+07:00").getTime();
export function photoBadge(a: Appointment, now = Date.now()): { text: string; className: string } | null {
  if (a.photo_count) return { text: `📷 ${a.photo_count} รูป`, className: "bg-[#EDF4EF] text-[#4C6B57]" };
  const start = new Date(a.scheduled_start).getTime();
  if (start < PHOTOS_SINCE || start > now || a.type === "presentation" || !["scheduled", "completed"].includes(a.status)) return null;
  return { text: "📷 ยังไม่มีรูป", className: "bg-[#FBEFE3] text-[#9A5B23]" };
}

// บรรทัด "เซล: X · ผู้สำรวจ: Y, Z" ของงาน
export function jobPeople(a: Appointment) {
  const parts: string[] = [];
  if (a.sales_name) parts.push(`เซล: ${a.sales_name}`);
  const people = [{ name: a.assigned_staff_name || "ยังไม่ระบุ", cover_name: a.cover_name }, ...(a.co_staff ?? [])];
  parts.push(`${ASSIGNEE_LABELS[a.type]}: ${people.map((p) => p.name + (p.cover_name ? ` (หยุด — แทนโดย ${p.cover_name})` : "")).join(", ")}`);
  return parts.join(" · ");
}

// ป้ายค่าสำรวจ: null ถ้าไม่มีค่าสำรวจ
export function surveyFeeBadge(a: Appointment): { text: string; className: string } | null {
  const fee = a.survey_fee != null ? Number(a.survey_fee) : 0;
  if (!fee) return null;
  const amount = fee.toLocaleString("th-TH", { maximumFractionDigits: 2 });
  return a.survey_fee_paid
    ? { text: `ค่าสำรวจ ${amount} · จ่ายแล้ว ✓`, className: "bg-[#EDF4EF] text-[#4C6B57]" }
    : { text: `ค่าสำรวจ ${amount} · ยังไม่จ่าย`, className: "bg-[#FBEFE3] text-[#9A5B23]" };
}

// ช่วงวันเวลาของงาน: วันเดียว "24 พ.ย. 2569 08:00–10:00" / หลายวัน "24–25 พ.ย. 2569 · 2 วัน (08:00–18:00)"
export function formatJobRange(a: Pick<Appointment, "scheduled_start" | "scheduled_end">) {
  const s = new Date(a.scheduled_start);
  const e = new Date(a.scheduled_end);
  const day = (d: Date, opts: Intl.DateTimeFormatOptions) => d.toLocaleDateString("th-TH", opts);
  const times = `${formatTime(a.scheduled_start)}–${formatTime(a.scheduled_end)}`;
  if (dateKey(s) === dateKey(e)) return `${day(s, { day: "numeric", month: "short", year: "numeric" })} ${times}`;
  const days = Math.round((new Date(e.getFullYear(), e.getMonth(), e.getDate()).getTime() - new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime()) / 86400000) + 1;
  const sameMonth = s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear();
  const range = sameMonth
    ? `${s.getDate()}–${day(e, { day: "numeric", month: "short", year: "numeric" })}`
    : `${day(s, { day: "numeric", month: "short" })} – ${day(e, { day: "numeric", month: "short", year: "numeric" })}`;
  return `${range} · ${days} วัน (${times})`;
}

// งานเลยกำหนด = เลยเวลาจบแล้ว แต่ยัง "นัดหมายแล้ว" (ยังไม่มีใครปิดงาน)
export const isOverdue = (a: Appointment, now = Date.now()) => a.status === "scheduled" && new Date(a.scheduled_end).getTime() < now;

// หัวข้อวัน: วันนี้ / พรุ่งนี้ / เมื่อวาน / อ. 9 ธ.ค. 2569
export function dayHeading(key: string) {
  const today = new Date();
  const t = dateKey(today);
  const tm = new Date(today);
  tm.setDate(today.getDate() + 1);
  const yd = new Date(today);
  yd.setDate(today.getDate() - 1);
  const label = new Date(`${key}T00:00:00`).toLocaleDateString("th-TH", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  if (key === t) return `วันนี้ · ${label}`;
  if (key === dateKey(tm)) return `พรุ่งนี้ · ${label}`;
  if (key === dateKey(yd)) return `เมื่อวาน · ${label}`;
  return label;
}

