import type { AppointmentType } from "./appointments";
import type { Fix } from "./siteSurvey";

export type PhotoFolder = { id: number; survey_id: number | null; name: string; address: string };
// ประเภทงาน — เลือกในกล้องก่อนถ่าย ขึ้นบนรูปด้วย (ตรงกับ KINDS ใน server/routes/photoFolders.js)
export type PhotoKind = "survey" | "installed" | "checkin";
export const PHOTO_KINDS: { key: PhotoKind; label: string; short: string }[] = [
  { key: "survey", label: "สำรวจหน้างาน", short: "สำรวจ" },
  { key: "installed", label: "ติดตั้งเสร็จ", short: "ติดตั้งเสร็จ" },
  { key: "checkin", label: "เช็กอินเข้างาน", short: "เช็กอิน" },
];
export const kindOf = (k: PhotoKind | null | undefined) => PHOTO_KINDS.find((x) => x.key === k);

// ประเภทรูปเริ่มต้นตามประเภทนัด (เปลี่ยนในกล้องได้)
export const KIND_FOR_JOB: Record<AppointmentType, PhotoKind> = { site_survey: "survey", installation: "installed", presentation: "checkin" };

export type FolderPhoto = { id: number; kind: PhotoKind | null; taken_at: string; lat: number | null; lng: number | null; bytes: number };
export type Shot = { key: string; blob: Blob; url: string; at: Date; fix: Fix; kind?: PhotoKind };

export const folderPhotoUrl = (p: { id: number }) => `/api/photo-folders/photo/${p.id}`;

const two = (n: number) => String(n).padStart(2, "0");
export const photoDay = (d: Date) => `${d.getFullYear() + 543}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const photoTime = (d: Date) => `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
export const safeName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").trim().slice(0, 80) || "รูปหน้างาน";

export async function uploadShot(folderId: number, s: Shot): Promise<FolderPhoto> {
  const q = new URLSearchParams({ key: s.key, at: s.at.toISOString() });
  if (s.kind) q.set("kind", s.kind);
  if (s.fix) {
    q.set("lat", String(s.fix.lat));
    q.set("lng", String(s.fix.lng));
  }
  const res = await fetch(`/api/photo-folders/${folderId}/photos?${q}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "image/jpeg" },
    body: s.blob,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.photo) throw new Error(data?.error || "ส่งรูปไม่สำเร็จ");
  return data.photo;
}

// รวมรูปทั้งโฟลเดอร์เป็น ZIP: ชื่อลูกค้า/2569-12-22/123005-ติดตั้งเสร็จ.jpg
export async function zipFolder(name: string, photos: FolderPhoto[], onProgress: (done: number) => void): Promise<File> {
  const { zipSync } = await import("fflate");
  const files: Record<string, Uint8Array> = {};
  const root = safeName(name);
  let done = 0;
  for (const p of photos) {
    const res = await fetch(folderPhotoUrl(p), { credentials: "include" });
    if (!res.ok) throw new Error("โหลดรูปไม่ครบ ลองใหม่อีกครั้ง");
    const d = new Date(p.taken_at);
    const base = `${root}/${photoDay(d)}/${photoTime(d)}${p.kind ? `-${kindOf(p.kind)?.short}` : ""}`;
    let path = `${base}.jpg`;
    for (let i = 2; path in files; i++) path = `${base}-${i}.jpg`;
    files[path] = new Uint8Array(await res.arrayBuffer());
    onProgress(++done);
  }
  const zip = zipSync(files, { level: 0 }); // รูป JPEG บีบอัดอยู่แล้ว
  return new File([zip as BlobPart], `${root}.zip`, { type: "application/zip" });
}
