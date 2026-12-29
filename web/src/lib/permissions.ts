// สำเนาของ server/lib/permissions.js — ใช้ซ่อน/แสดงปุ่มในหน้าเว็บ (หลังบ้านเช็กซ้ำอีกชั้นเสมอ)
// แก้สิทธิ์ต้องแก้ทั้งสองไฟล์ให้ตรงกัน

type StaffLike = { id: number; role: string; is_owner?: boolean } | null | undefined;

const PERMISSIONS = {
  "customers.create": ["admin", "assistant", "sales", "surveyor"],      // เพิ่มลูกค้าใหม่
  "customers.edit": ["admin", "assistant", "sales", "surveyor"],        // แก้ข้อมูลลูกค้า — เฉพาะที่ตัวเองสร้าง/ได้รับมอบหมาย (ดู customers.editAll)
  "customers.filterByStaff": ["admin", "assistant"],                   // หน้าลูกค้า: กรองตามผู้สร้าง/เซล
  "customers.assignSales": ["admin", "assistant"],                     // เปลี่ยนเซลผู้ดูแลลูกค้า
  "location.update": ["admin", "assistant"],                            // อัปเดตตำแหน่งหน้างาน (+ ช่าง/ผู้สำรวจที่ได้รับมอบหมายงานของลูกค้านั้น)
  "customers.editAll": ["admin"],                                       // แก้ข้อมูลลูกค้าได้ทุกคน + ลบ/กู้คืนจากถังขยะ
  "appointments.create": ["admin", "assistant"],                         // สร้างงานนัดหมาย — เซลปิดไว้ชั่วคราว (2026-11-25) จนกว่าทีมใช้งานคล่อง เปิดคืนได้โดยเติม "sales"
  "appointments.editAny": ["admin", "assistant"],                        // แก้งานของทุกคน — เซลปิดไว้ชั่วคราว (2026-11-25) จนกว่าทีมใช้งานคล่อง เปิดคืนได้โดยเติม "sales"
  "appointments.editOwn": [],                                            // แก้เฉพาะงานที่มอบหมายให้ตัวเอง — ปิดไว้ (2026-11-25): นอกจากเจ้าของ/แอดมิน/ผู้ช่วยแอดมิน ให้ดูได้อย่างเดียว (เดิม surveyor, installer)
  "chat.view": ["admin", "assistant", "sales", "viewer", "surveyor"],    // ดูแชท (เซล/ผู้สำรวจ: แชทของตัวเอง + แชทที่ยังไม่มีคนดูแล)
  "chat.viewAll": ["admin", "assistant", "viewer"],
  "chat.reply": ["admin", "assistant", "sales", "surveyor"],             // ตอบแชท / รับเรื่อง / ติดป้าย
  "chat.seeUnassigned": ["admin", "assistant", "sales", "viewer", "surveyor"], // เห็นแชทที่ยังไม่มีคนดูแล (เพิ่มผู้สำรวจ 2026-12-07)
  "chat.assignOthers": ["admin", "assistant"],
  "reports.view": ["admin", "assistant", "sales", "viewer"],
  "reports.viewAll": ["admin", "assistant", "viewer"],
  "appointments.fee": ["admin", "assistant"],                            // กรอกค่าสำรวจ / กด "จ่ายแล้ว" — เซลปิดไว้ชั่วคราว (2026-11-25) จนกว่าทีมใช้งานคล่อง เปิดคืนได้โดยเติม "sales"
  "appointments.override": ["admin", "assistant"],                     // สำรวจ: จองนอกช่องคิว / จองซ้อนได้ ("เวลาอื่น")
  "timeoff.manageAll": ["admin", "assistant"],                         // แจ้งหยุดแทนพนักงานคนอื่น
  "quotes.view": ["admin", "assistant", "sales", "surveyor", "viewer"], // ดูใบเสนอราคา (เซล: ของตัวเอง, ผู้สำรวจ: ลูกค้าที่ได้รับงานสำรวจ — ดูอย่างเดียว)
  "quotes.viewAll": ["admin", "assistant", "viewer"],                   // เห็นใบเสนอราคาทุกใบ
  "quotes.create": ["admin", "assistant", "sales"],                     // สร้าง/แก้ใบ, พิมพ์ PDF (เซล: เฉพาะใบตัวเอง)
  "quotes.editPrice": ["admin", "assistant"],                           // แก้ราคา ส่วนลด VAT เพิ่มรายการเอง เลือกสาขา (อนุมัติ/ลบ/ตั้งราคากลาง = เจ้าของเท่านั้น)
  "photos.use": ["admin", "assistant", "surveyor", "installer"],                            // รูปหน้างาน: เห็นทุกโฟลเดอร์ ถ่าย/ดู/โหลดได้ (ลบได้เฉพาะเจ้าของ) — คนอื่นที่มีชื่อในนัด ใช้ได้เฉพาะโฟลเดอร์ของนัดนั้น
  "staff.manage": ["admin"],
} as const;

export type Permission = keyof typeof PERMISSIONS;

export function can(staff: StaffLike, permission: Permission): boolean {
  if (!staff) return false;
  if (staff.is_owner) return true;
  return (PERMISSIONS[permission] as readonly string[]).includes(staff.role);
}

export function isOwner(staff: StaffLike): boolean {
  return Boolean(staff?.is_owner);
}

export function canEditAppointment(staff: StaffLike, assignedStaffId: number | null | undefined): boolean {
  if (can(staff, "appointments.editAny")) return true;
  return can(staff, "appointments.editOwn") && !!staff && assignedStaffId === staff.id;
}
