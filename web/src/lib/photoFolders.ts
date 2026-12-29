import type { AppointmentType } from "./appointments";
import { spotLabel } from "./photoSpots";
import type { Fix, SitePhotos } from "./siteSurvey";

export type PhotoFolder = { id: number; survey_id: number | null; name: string; address: string; spots_na?: string[] };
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

export type FolderPhoto = { id: number; kind: PhotoKind | null; spot?: string | null; by_name?: string | null; taken_at: string; lat: number | null; lng: number | null; bytes: number };
export type Shot = { key: string; blob: Blob; url: string; at: Date; fix: Fix; kind?: PhotoKind; stamped?: Blob; spot?: string };

export const folderPhotoUrl = (p: { id: number }) => `/api/photo-folders/photo/${p.id}`;

const two = (n: number) => String(n).padStart(2, "0");
export const photoDay = (d: Date) => `${d.getFullYear() + 543}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const photoTime = (d: Date) => `${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
export const safeName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").trim().slice(0, 80) || "รูปหน้างาน";

// ป้ายบนรูป: จุดที่ถ่าย (รูปสะอาด) หรือประเภทงาน (รูปมี Time Stamp)
export const photoTag = (p: FolderPhoto) => spotLabel(p.spot) ?? kindOf(p.kind)?.short;

async function sendJpeg<T>(url: string, s: Shot, blob: Blob, extra: Record<string, string | undefined>): Promise<T> {
  const q = new URLSearchParams({ key: s.key, at: s.at.toISOString() });
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v);
  if (s.fix) {
    q.set("lat", String(s.fix.lat));
    q.set("lng", String(s.fix.lng));
  }
  const res = await fetch(`${url}?${q}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "image/jpeg" },
    body: blob,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error || "ส่งรูปไม่สำเร็จ");
  return data;
}

export const uploadShot = async (folderId: number, s: Shot) =>
  (await sendJpeg<{ photo: FolderPhoto }>(`/api/photo-folders/${folderId}/photos`, s, s.blob, { kind: s.kind, spot: s.spot })).photo;

// รูปมี Time Stamp → ช่องว่างช่องแรกในภาคผนวก ข ของนัดนี้ (เต็มแล้วเซิร์ฟเวอร์ไม่เขียนทับ)
export const uploadFormShot = async (jobId: number, slot: string, s: Shot) =>
  (await sendJpeg<{ photos: SitePhotos }>(`/api/site-surveys/for-appointment/${jobId}/photos`, s, s.stamped!, { slot })).photos;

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
    const base = `${root}/${photoDay(d)}/${photoTime(d)}${photoTag(p) ? `-${safeName(photoTag(p)!)}` : ""}`;
    let path = `${base}.jpg`;
    for (let i = 2; path in files; i++) path = `${base}-${i}.jpg`;
    files[path] = new Uint8Array(await res.arrayBuffer());
    onProgress(++done);
  }
  const zip = zipSync(files, { level: 0 }); // รูป JPEG บีบอัดอยู่แล้ว
  return new File([zip as BlobPart], `${root}.zip`, { type: "application/zip" });
}
