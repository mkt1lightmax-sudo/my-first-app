import { useEffect, useRef, useState } from "react";

// ช่องเซ็นชื่อบนจอ — ใช้นิ้วหรือปากกา แล้วได้รูป PNG พื้นใส
export default function SignaturePad({ title, onDone, onCancel }: { title: string; onDone: (png: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);

  useEffect(() => {
    const c = ref.current!;
    const r = c.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    c.width = Math.round(r.width * dpr);
    c.height = Math.round(r.height * dpr);
    const g = c.getContext("2d")!;
    g.scale(dpr, dpr);
    g.lineWidth = 2.4;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.strokeStyle = "#1b3d8f";
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white">
      <div className="flex items-center gap-2 border-b p-3">
        <div className="flex-1 font-semibold text-gray-900">{title}</div>
        <button type="button" onClick={onCancel} className="rounded-lg border px-3 py-1.5 text-sm">
          ยกเลิก
        </button>
      </div>
      <div className="relative flex-1 p-3">
        <canvas
          ref={ref}
          className="h-full w-full touch-none rounded-xl border-2 border-dashed border-gray-300 bg-gray-50"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drawing.current = true;
            const g = ref.current!.getContext("2d")!;
            const [x, y] = pos(e);
            g.beginPath();
            g.moveTo(x, y);
            g.lineTo(x + 0.1, y + 0.1);
            g.stroke();
            setEmpty(false);
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return;
            const g = ref.current!.getContext("2d")!;
            const [x, y] = pos(e);
            g.lineTo(x, y);
            g.stroke();
          }}
          onPointerUp={() => (drawing.current = false)}
          onPointerCancel={() => (drawing.current = false)}
        />
        {empty && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-gray-400">เซ็นชื่อในกรอบนี้</p>}
      </div>
      <div className="flex gap-2 border-t p-3">
        <button
          type="button"
          onClick={() => {
            const c = ref.current!;
            c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
            setEmpty(true);
          }}
          className="flex-1 rounded-xl border py-3 text-sm font-medium"
        >
          ล้าง
        </button>
        <button
          type="button"
          disabled={empty}
          onClick={() => onDone(trimmed(ref.current!))}
          className="flex-[2] rounded-xl bg-brand-navy py-3 text-sm font-semibold text-white disabled:opacity-40"
        >
          ใช้ลายเซ็นนี้
        </button>
      </div>
    </div>
  );
}

// ตัดขอบว่างรอบลายเซ็น แล้วย่อให้ไม่เกิน 600px
function trimmed(c: HTMLCanvasElement) {
  const g = c.getContext("2d")!;
  const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
  let x0 = width,
    y0 = height,
    x1 = 0,
    y1 = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3] > 10) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  const pad = 8;
  x0 = Math.max(0, x0 - pad);
  y0 = Math.max(0, y0 - pad);
  const w = Math.min(width, x1 + pad) - x0;
  const h = Math.min(height, y1 + pad) - y0;
  const k = Math.min(1, 600 / w);
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(w * k));
  out.height = Math.max(1, Math.round(h * k));
  out.getContext("2d")!.drawImage(c, x0, y0, w, h, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}
