import { useEffect, useRef, useState } from "react";

// แสดง PDF ทุกหน้าในแอปเอง (มือถือ: Android แสดง PDF ในหน้าเว็บไม่ได้ / iPhone เห็นแค่หน้าแรก)
// โหลดตัวอ่าน PDF เฉพาะตอนเปิดไฟล์ ไม่ทำให้แอปหน้าอื่นช้า — แตะหน้าเอกสาร = ขยาย/ย่อ
export default function PdfPages({ url, onFail }: { url: string; onFail: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ok">("loading");
  const [zoomed, setZoomed] = useState(false);
  const failRef = useRef(onFail);
  failRef.current = onFail;

  useEffect(() => {
    let stopped = false;
    let destroy: (() => void) | null = null;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        const task = pdfjs.getDocument({ url, withCredentials: true });
        destroy = () => void task.destroy();
        const doc = await task.promise;
        const box = boxRef.current;
        if (stopped || !box) return;
        // วาดคมพอสำหรับขยาย 2 เท่า แต่ไม่ใหญ่จนมือถือหน่วยความจำไม่พอ
        const target = Math.min(2400, box.clientWidth * Math.min(3, window.devicePixelRatio || 1) * 2);
        for (let n = 1; n <= doc.numPages; n++) {
          const page = await doc.getPage(n);
          if (stopped) return;
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: target / base.width });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          canvas.className = "block w-full bg-white shadow";
          canvas.setAttribute("aria-label", `หน้า ${n} จาก ${doc.numPages}`);
          box.appendChild(canvas);
          if (n === 1) setStatus("ok");
          await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise;
        }
      } catch {
        if (!stopped) failRef.current();
      }
    })();
    return () => {
      stopped = true;
      destroy?.();
    };
  }, [url]);

  return (
    <div className="min-h-0 flex-1 overflow-auto overscroll-contain bg-gray-800 p-3">
      {status === "loading" && <p className="py-10 text-center text-sm text-white/70">กำลังเปิดไฟล์…</p>}
      <div
        ref={boxRef}
        onClick={() => setZoomed((z) => !z)}
        className={`flex flex-col gap-3 ${zoomed ? "w-[200%] cursor-zoom-out" : "w-full cursor-zoom-in"}`}
      />
    </div>
  );
}
