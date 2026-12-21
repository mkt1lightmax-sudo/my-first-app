import { useEffect, useRef, useState } from "react";
import { loadPdfjs } from "./pdfLoader";

// แสดง PDF ทุกหน้าในแอปเอง (มือถือ: Android แสดง PDF ในหน้าเว็บไม่ได้ / iPhone เห็นแค่หน้าแรก)
// เร็วขึ้น: โหลดตัวอ่านกับดึงไฟล์พร้อมกัน, วาดคมเท่าจอ, หน้าถัดไปวาดเมื่อเลื่อนใกล้ถึง — แตะหน้าเอกสาร = ขยาย/ย่อ
export default function PdfPages({ url, onFail }: { url: string; onFail: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ok">("loading");
  const [zoomed, setZoomed] = useState(false);
  const failRef = useRef(onFail);
  failRef.current = onFail;

  useEffect(() => {
    let stopped = false;
    let cleanup: (() => void) | null = null;
    (async () => {
      try {
        const file = fetch(url, { credentials: "include" }).then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.arrayBuffer();
        });
        const [pdfjs, data] = await Promise.all([loadPdfjs(), file]);
        if (stopped) return;
        const task = pdfjs.getDocument({ data });
        const doc = await task.promise;
        const box = boxRef.current;
        if (stopped || !box) return void task.destroy();
        // คมเท่าจอ (ไม่วาดเผื่อขยาย 2 เท่า) — เบากว่าเดิมราว 4 เท่า
        const target = Math.min(1800, box.clientWidth * Math.min(3, window.devicePixelRatio || 1));
        const first = await doc.getPage(1);
        const ratio = first.getViewport({ scale: 1 }).height / first.getViewport({ scale: 1 }).width;

        const draw = async (n: number, canvas: HTMLCanvasElement) => {
          const page = n === 1 ? first : await doc.getPage(n);
          if (stopped) return;
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: target / base.width });
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.style.aspectRatio = "";
          await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise;
        };

        // ช่องว่างทุกหน้า (สัดส่วนเท่าหน้าแรก) → วาดเฉพาะหน้าที่ใกล้จะเห็น
        const canvases: HTMLCanvasElement[] = [];
        for (let n = 1; n <= doc.numPages; n++) {
          const c = document.createElement("canvas");
          c.className = "block w-full bg-white shadow";
          c.style.aspectRatio = `1 / ${ratio}`;
          c.dataset.page = String(n);
          c.setAttribute("aria-label", `หน้า ${n} จาก ${doc.numPages}`);
          box.appendChild(c);
          canvases.push(c);
        }
        await draw(1, canvases[0]);
        if (stopped) return;
        setStatus("ok");

        let queue = Promise.resolve();
        const io = new IntersectionObserver(
          (entries) => {
            for (const e of entries) {
              if (!e.isIntersecting) continue;
              const c = e.target as HTMLCanvasElement;
              io.unobserve(c);
              queue = queue.then(() => (stopped ? undefined : draw(Number(c.dataset.page), c))).catch(() => {});
            }
          },
          { root: box.parentElement, rootMargin: "800px 0px" }
        );
        canvases.slice(1).forEach((c) => io.observe(c));
        cleanup = () => {
          io.disconnect();
          void task.destroy();
        };
      } catch {
        if (!stopped) failRef.current();
      }
    })();
    return () => {
      stopped = true;
      cleanup?.();
    };
  }, [url]);

  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain bg-gray-800 p-3">
      {status === "loading" && <p className="py-10 text-center text-sm text-white/70">กำลังเปิดไฟล์…</p>}
      <div
        ref={boxRef}
        onClick={() => setZoomed((z) => !z)}
        className={`flex flex-col gap-3 ${status === "loading" ? "invisible h-0 overflow-hidden" : ""} ${zoomed ? "w-[200%] cursor-zoom-out" : "w-full cursor-zoom-in"}`}
      />
    </div>
  );
}
