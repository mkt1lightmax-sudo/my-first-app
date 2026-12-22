import type { ChatMessage } from "../../lib/chat";

// ลิงก์ไฟล์ของข้อความ: ที่เราส่งเองอยู่ที่ /api/chat/media/<token>, ที่ลูกค้าส่งดึงผ่าน /api/chat/messages/:id/content
export const mediaUrl = (m: ChatMessage) =>
  m.meta?.mediaToken ? `/api/chat/media/${m.meta.mediaToken}` : `/api/chat/messages/${m.id}/content`;

export const hasMedia = (m: ChatMessage) => m.message_type === "image" || m.message_type === "file";

// ดึงไฟล์มาเป็น File (ใช้บันทึก / แชร์) — throw ข้อความภาษาไทยถ้าไฟล์หมดอายุ
async function loadFile(m: ChatMessage): Promise<File> {
  const res = await fetch(mediaUrl(m), { credentials: "include" });
  if (!res.ok) throw new Error(res.status === 410 ? "ไฟล์นี้หมดอายุแล้ว (LINE/Facebook ลบไปแล้ว)" : "ดึงไฟล์ไม่สำเร็จ");
  const blob = await res.blob();
  const type = blob.type || "application/octet-stream";
  const ext = type.includes("png") ? "png" : type.includes("pdf") ? "pdf" : type.includes("jpeg") || type.includes("jpg") ? "jpg" : "bin";
  const name = m.meta?.fileName || `lightmax-${m.id}.${ext}`;
  return new File([blob], name, { type });
}

const canShareFiles = (f: File) => typeof navigator.canShare === "function" && navigator.canShare({ files: [f] });

function download(f: File) {
  const url = URL.createObjectURL(f);
  const a = document.createElement("a");
  a.href = url;
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// บันทึก: มือถือเปิดเมนูแชร์ของเครื่อง (มี "บันทึกรูปภาพ") / คอมดาวน์โหลดลงเครื่อง
export async function saveMedia(m: ChatMessage): Promise<string> {
  const f = await loadFile(m);
  const touch = window.matchMedia("(pointer: coarse)").matches;
  if (touch && canShareFiles(f)) {
    // ผู้ใช้กดยกเลิก = จบ / เบราว์เซอร์ไม่ยอมแชร์ (เช่น iPhone หลังรอโหลดนาน) = ดาวน์โหลดแทน
    try {
      await navigator.share({ files: [f] });
      return "";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "";
    }
  }
  download(f);
  return "ดาวน์โหลดแล้ว";
}

// แชร์ออกไปแอปอื่น (LINE ส่วนตัว / อีเมล ฯลฯ) — เครื่องที่แชร์ไฟล์ไม่ได้ จะดาวน์โหลดแทน
export async function shareMedia(m: ChatMessage): Promise<string> {
  const f = await loadFile(m);
  if (canShareFiles(f)) {
    // ผู้ใช้กดยกเลิก = จบ / เบราว์เซอร์ไม่ยอมแชร์ (เช่น iPhone หลังรอโหลดนาน) = ดาวน์โหลดแทน
    try {
      await navigator.share({ files: [f] });
      return "";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "";
    }
  }
  download(f);
  return "เครื่องนี้แชร์ไฟล์ไม่ได้ — ดาวน์โหลดให้แทนแล้ว";
}

// บันทึกจากลิงก์ (ใช้ในหน้าดูรูปขนาดเต็ม)
export async function saveUrl(url: string, name: string): Promise<string> {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(res.status === 410 ? "ไฟล์นี้หมดอายุแล้ว" : "ดึงไฟล์ไม่สำเร็จ");
  const blob = await res.blob();
  const f = new File([blob], name, { type: blob.type || "image/jpeg" });
  return saveFile(f);
}

export async function saveFile(f: File): Promise<string> {
  const touch = window.matchMedia("(pointer: coarse)").matches;
  if (touch && canShareFiles(f)) {
    // ผู้ใช้กดยกเลิก = จบ / เบราว์เซอร์ไม่ยอมแชร์ (เช่น iPhone หลังรอโหลดนาน) = ดาวน์โหลดแทน
    try {
      await navigator.share({ files: [f] });
      return "";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "";
    }
  }
  download(f);
  return "ดาวน์โหลดแล้ว";
}
