import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../../lib/api";

// ลายเซ็นของฉัน — เซ็นด้วยนิ้ว/เมาส์ครั้งเดียว ระบบเก็บไว้ใช้ทุกใบ
export default function SignaturePad({ current, onClose, onSaved }: { current: string | null; onClose: () => void; onSaved: (img: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext("2d")!;
    ctx.lineWidth = 3.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#1B2A4A";
    const pos = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      return [((e.clientX - r.left) * cv.width) / r.width, ((e.clientY - r.top) * cv.height) / r.height];
    };
    const down = (e: PointerEvent) => {
      drawing.current = true;
      cv.setPointerCapture(e.pointerId);
      const [x, y] = pos(e);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 0.1, y + 0.1);
      ctx.stroke();
      setEmpty(false);
    };
    const move = (e: PointerEvent) => {
      if (!drawing.current) return;
      const [x, y] = pos(e);
      ctx.lineTo(x, y);
      ctx.stroke();
    };
    const up = () => (drawing.current = false);
    cv.addEventListener("pointerdown", down);
    cv.addEventListener("pointermove", move);
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", up);
    return () => {
      cv.removeEventListener("pointerdown", down);
      cv.removeEventListener("pointermove", move);
      cv.removeEventListener("pointerup", up);
      cv.removeEventListener("pointercancel", up);
    };
  }, []);

  function clear() {
    const cv = ref.current!;
    cv.getContext("2d")!.clearRect(0, 0, cv.width, cv.height);
    setEmpty(true);
  }

  // ตัดขอบว่างออก ให้รูปเล็กและวางในช่องเซ็นได้พอดี
  function cropped() {
    const cv = ref.current!;
    const { width: W, height: H } = cv;
    const px = cv.getContext("2d")!.getImageData(0, 0, W, H).data;
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (px[(y * W + x) * 4 + 3] > 10) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    if (x1 < x0) return null;
    const pad = 6;
    x0 = Math.max(0, x0 - pad);
    y0 = Math.max(0, y0 - pad);
    const w = Math.min(W, x1 + pad) - x0;
    const h = Math.min(H, y1 + pad) - y0;
    const out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    out.getContext("2d")!.drawImage(cv, x0, y0, w, h, 0, 0, w, h);
    return out.toDataURL("image/png");
  }

  async function save() {
    const img = cropped();
    if (!img) return setMsg("เซ็นในกรอบก่อน");
    setBusy(true);
    try {
      await api.put("/quotes/me/signature", { img });
      onSaved(img);
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm("ลบลายเซ็นที่บันทึกไว้?")) return;
    setBusy(true);
    try {
      await api.delete("/quotes/me/signature");
      onSaved(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-semibold text-brand-navy">ลายเซ็นของฉัน</h3>
        <p className="mb-3 text-xs text-gray-500">เซ็นในกรอบด้วยนิ้วหรือเมาส์ ระบบจะใช้ลายเซ็นนี้ตอนกด "ลงนาม" ในใบเสนอราคา</p>
        {current && (
          <div className="mb-2 flex items-center gap-2 text-xs text-gray-500">
            ที่บันทึกไว้: <img src={current} alt="" className="h-8 rounded border bg-white px-1" />
          </div>
        )}
        <canvas ref={ref} width={520} height={170} className="block aspect-[520/170] w-full cursor-crosshair touch-none rounded-lg border border-dashed border-gray-400 bg-white" />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={clear} className="rounded-lg border px-3 py-1.5 text-sm">
            ล้าง
          </button>
          {current && (
            <button type="button" onClick={remove} disabled={busy} className="rounded-lg border border-red-200 px-3 py-1.5 text-sm text-red-600">
              ลบที่บันทึกไว้
            </button>
          )}
          <span className="flex-1" />
          <button type="button" onClick={onClose} className="rounded-lg border px-3 py-1.5 text-sm">
            ปิด
          </button>
          <button type="button" onClick={save} disabled={busy || empty} className="rounded-lg bg-brand-navy px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
            บันทึกลายเซ็น
          </button>
        </div>
        {msg && <p className="mt-2 text-xs text-red-600">{msg}</p>}
      </div>
    </div>
  );
}
