import { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { isOwner } from "../../lib/permissions";
import { blobToBase64 } from "../../lib/imageResize";
import { clearShopStickerCache, type ShopSticker } from "./ShopStickerPicker";

const MAX_SIDE = 240; // ขนาดราวสติกเกอร์ทั่วไป (Messenger แสดงตามขนาดรูป)

// ย่อรูปสติกเกอร์ให้ด้านยาวไม่เกิน 240px — เก็บเป็น PNG (พื้นใสยังใสอยู่)
async function prepareSticker(file: File): Promise<string> {
  if (file.type !== "image/png" && file.type !== "image/jpeg" && file.type !== "image/webp") {
    throw new Error("เลือกรูป PNG, JPG หรือ WEBP");
  }
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode().catch(() => {
    throw new Error("เปิดรูปนี้ไม่ได้");
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("ย่อรูปไม่สำเร็จ"))), "image/png")
  );
  if (blob.size > 1024 * 1024) throw new Error("รูปใหญ่เกินไป");
  return blobToBase64(blob);
}

// หน้าแอดมิน: จัดการสติกเกอร์ร้าน (รูปที่ทีมแตะส่งในแชท Facebook / Instagram)
export default function ShopStickersPage() {
  const { staff } = useAuth();
  const [stickers, setStickers] = useState<ShopSticker[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  function load() {
    api
      .get<{ ok: true; stickers: ShopSticker[] }>("/chat/shop-stickers")
      .then((d) => setStickers(d.stickers))
      .catch(() => setError("โหลดสติกเกอร์ไม่สำเร็จ"));
  }
  useEffect(load, []);

  if (staff && !isOwner(staff)) return <Navigate to="/chat" replace />;

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const data = await prepareSticker(file);
        const label = file.name.replace(/\.[^.]+$/, "");
        await api.post("/chat/shop-stickers", { data, contentType: "image/png", label });
      }
      clearShopStickerCache();
      load();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : "เพิ่มรูปไม่สำเร็จ");
      load();
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function move(index: number, dir: -1 | 1) {
    if (!stickers) return;
    const next = [...stickers];
    const j = index + dir;
    if (j < 0 || j >= next.length) return;
    [next[index], next[j]] = [next[j], next[index]];
    setStickers(next);
    try {
      await api.post("/chat/shop-stickers/order", { ids: next.map((s) => s.id) });
      clearShopStickerCache();
    } catch {
      setError("บันทึกลำดับไม่สำเร็จ");
      load();
    }
  }

  async function remove(s: ShopSticker) {
    if (!confirm(`ลบสติกเกอร์${s.label ? ` "${s.label}"` : ""}? (แชทเก่าที่เคยส่งไปแล้วยังเห็นรูปอยู่)`)) return;
    try {
      await api.delete(`/chat/shop-stickers/${s.id}`);
      clearShopStickerCache();
      load();
    } catch {
      setError("ลบไม่สำเร็จ");
    }
  }

  return (
    <div className="mx-auto max-w-2xl p-4">
      <h1 className="text-lg font-semibold text-gray-900">สติกเกอร์ร้าน</h1>
      <p className="mt-1 text-sm text-gray-500">
        รูปที่ทีมแตะส่งในแชท Facebook / Instagram ได้ทันที (ลูกค้าเห็นเป็นรูปภาพ) · แนะนำ PNG พื้นใส
      </p>

      {error && <p className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}

      <div className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-4">
        {stickers?.map((s, i) => (
          <div key={s.id} className="rounded-xl border bg-white p-2">
            <div className="flex aspect-square items-center justify-center rounded-lg bg-gray-50">
              <img src={s.url} alt={s.label} className="h-[85%] w-[85%] object-contain" />
            </div>
            <div className="mt-1 truncate text-center text-[11px] text-gray-500">{s.label || "—"}</div>
            <div className="mt-1 flex items-center justify-between">
              <button onClick={() => move(i, -1)} disabled={i === 0} className="px-1.5 text-gray-500 disabled:opacity-30" aria-label="เลื่อนไปก่อน">
                ‹
              </button>
              <button onClick={() => remove(s)} className="text-[11px] text-brand-red">
                ลบ
              </button>
              <button
                onClick={() => move(i, 1)}
                disabled={i === stickers.length - 1}
                className="px-1.5 text-gray-500 disabled:opacity-30"
                aria-label="เลื่อนไปหลัง"
              >
                ›
              </button>
            </div>
          </div>
        ))}
        <button
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="flex aspect-square flex-col items-center justify-center rounded-xl border-2 border-dashed border-gray-300 bg-white text-sm text-gray-500 disabled:opacity-50"
        >
          <span className="text-2xl">＋</span>
          {busy ? "กำลังเพิ่ม..." : "เพิ่มรูป"}
        </button>
      </div>
      {!stickers && !error && <p className="mt-4 text-sm text-gray-400">กำลังโหลด...</p>}
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />
    </div>
  );
}
