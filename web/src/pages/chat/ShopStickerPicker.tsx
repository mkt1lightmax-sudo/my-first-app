import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";

export type ShopSticker = { id: number; label: string; url: string };

let cached: ShopSticker[] | null = null;
export function clearShopStickerCache() {
  cached = null;
}

// แผงสติกเกอร์ร้าน (แชท Facebook / Instagram) — แตะ = ส่งเป็นรูปทันที
export default function ShopStickerPicker({
  sending,
  canManage,
  onPick,
  onClose,
}: {
  sending: boolean;
  canManage: boolean;
  onPick: (s: ShopSticker) => void;
  onClose: () => void;
}) {
  const [stickers, setStickers] = useState<ShopSticker[] | null>(cached);

  useEffect(() => {
    if (cached) return;
    api
      .get<{ ok: true; stickers: ShopSticker[] }>("/chat/shop-stickers")
      .then((d) => {
        cached = d.stickers;
        setStickers(d.stickers);
      })
      .catch(() => setStickers([]));
  }, []);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center">
      <div className="absolute inset-0 bg-black/20" onClick={onClose} />
      <div className="relative flex max-h-[55vh] w-full max-w-md flex-col rounded-t-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between px-4 pb-2 pt-3">
          <span className="text-sm font-semibold text-gray-900">สติกเกอร์ร้าน</span>
          <span className="h-1 w-10 rounded-full bg-gray-200" />
          <button onClick={onClose} className="text-sm text-gray-500">
            ปิด
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-3">
          {!stickers && <p className="py-8 text-center text-sm text-gray-400">กำลังโหลด...</p>}
          {stickers && stickers.length === 0 && (
            <p className="py-8 text-center text-sm text-gray-500">
              ยังไม่มีสติกเกอร์ร้าน
              {canManage && (
                <>
                  {" — "}
                  <Link to="/chat/stickers" className="text-brand-navy underline">
                    เพิ่มรูป
                  </Link>
                </>
              )}
            </p>
          )}
          <div className="grid grid-cols-4 gap-2">
            {stickers?.map((s) => (
              <button
                key={s.id}
                onClick={() => onPick(s)}
                disabled={sending}
                title={s.label || undefined}
                className="flex aspect-square items-center justify-center rounded-2xl bg-gray-50 p-1.5 transition active:scale-95 active:bg-gray-100 disabled:opacity-40"
                aria-label={s.label ? `ส่งสติกเกอร์ ${s.label}` : "ส่งสติกเกอร์"}
              >
                <img src={s.url} alt="" loading="lazy" className="h-full w-full object-contain" />
              </button>
            ))}
          </div>
        </div>
        <p className="border-t border-gray-100 px-4 py-2 text-center text-[11px] text-gray-400">
          {sending ? "กำลังส่ง..." : "แตะเพื่อส่งทันที · ลูกค้าเห็นเป็นรูปภาพ"}
        </p>
      </div>
    </div>
  );
}
