// ที่เก็บรูปงานสำรวจ — Vercel Blob แบบ private (ดูได้ผ่านแอปเท่านั้น)
// ต่อ Blob แล้ว Vercel ใส่ BLOB_STORE_ID ให้เอง (SDK ยืนยันตัวตนผ่าน OIDC ไม่ต้องมี token ถาวร)
// ยังไม่ได้ต่อ Blob → เก็บในฐานข้อมูลแทน ใช้ทดสอบในเครื่อง
const { query } = require("../db/pool");

const useBlob = () => Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);

async function save(pathname, buf, contentType) {
  if (useBlob()) {
    const { put } = require("@vercel/blob");
    const r = await put(pathname, buf, { access: "private", contentType, addRandomSuffix: true });
    return r.pathname;
  }
  const key = pathname.replace(/(\.\w+)$/, `-${Math.random().toString(36).slice(2, 10)}$1`);
  await query("INSERT INTO site_survey_files (path, content_type, bytes) VALUES ($1, $2, $3)", [key, contentType, buf]);
  return key;
}

// คืน { type, body } — body เป็น stream (Blob) หรือ Buffer (ฐานข้อมูล)
async function read(pathname) {
  if (useBlob()) {
    const { get } = require("@vercel/blob");
    const r = await get(pathname, { access: "private" }).catch((e) => {
      console.error("blob read failed:", e.message);
      return null;
    });
    if (r) return { type: r.blob?.contentType || "image/jpeg", body: r.stream };
    // รูปที่ถ่ายก่อนต่อ Blob ยังอยู่ในฐานข้อมูล
  }
  const row = (await query("SELECT content_type, bytes FROM site_survey_files WHERE path = $1", [pathname])).rows[0];
  return row ? { type: row.content_type, body: row.bytes } : null;
}

async function remove(pathname) {
  try {
    if (useBlob()) {
      const { del } = require("@vercel/blob");
      await del(pathname).catch(() => {});
    }
    await query("DELETE FROM site_survey_files WHERE path = $1", [pathname]);
  } catch {
    // ลบไม่สำเร็จไม่เป็นไร — แค่เหลือไฟล์ค้าง
  }
}

module.exports = { save, read, remove, useBlob };
