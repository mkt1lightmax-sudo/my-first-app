import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChatMessage } from "../../lib/chat";
import { mediaUrl } from "./MessageContent";
import { saveUrl } from "./mediaActions";
import { useBackToClose } from "../../lib/useBackToClose";

// ดูรูปเต็มจอ: มือถือปัดซ้าย-ขวา / คอมกดลูกศร เพื่อดูรูปอื่นในแชทเดียวกัน — แตะรูป = ขยายแล้วเลื่อนดู
// ใช้กับรูปหน้างานด้วย: ส่ง urlOf (ลิงก์รูป) / nameOf (ชื่อไฟล์) / onDelete มาเอง
type Props<T extends { id: number }> = {
  images: T[];
  startId: number;
  onClose: () => void;
  urlOf: (m: T) => string;
  nameOf?: (m: T) => string;
  onDelete?: (m: T) => void;
};

export default function ChatImageViewer(props: { images: ChatMessage[]; startId: number; onClose: () => void }) {
  return <ImageViewer {...props} urlOf={mediaUrl} />;
}

export function ImageViewer<T extends { id: number }>({ images, startId, onClose, urlOf, nameOf, onDelete }: Props<T>) {
  useBackToClose(onClose);
  const stripRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(() => Math.max(0, images.findIndex((m) => m.id === startId)));
  const indexRef = useRef(index);
  const [zoomed, setZoomed] = useState(false);
  const current = images[index];
  const last = images.length - 1;

  function show(i: number) {
    if (i === indexRef.current) return;
    indexRef.current = i;
    setIndex(i);
    setZoomed(false);
  }

  function go(step: number) {
    const el = stripRef.current;
    const i = Math.min(last, Math.max(0, indexRef.current + step));
    show(i);
    if (el) el.scrollLeft = i * el.clientWidth;
  }

  // เปิดมาที่รูปที่กด และอยู่รูปเดิมเมื่อหมุนจอ / ย่อขยายหน้าต่าง
  useLayoutEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const align = () => {
      el.scrollLeft = indexRef.current * el.clientWidth;
    };
    align();
    const ro = new ResizeObserver(align);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === "ArrowRight") go(1);
      else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!current) return null;
  const src = urlOf(current);
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const arrow = "absolute top-1/2 hidden h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full bg-white/15 text-3xl leading-none text-white hover:bg-white/30 md:flex";

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black" role="dialog" aria-label="ดูรูป">
      <div className="flex flex-shrink-0 items-center gap-2 p-3 text-sm text-white">
        <span className="min-w-0 flex-1 whitespace-nowrap text-white/70">
          {index + 1} / {images.length}
        </span>
        <button
          onClick={() => saveUrl(src, nameOf ? nameOf(current) : `lightmax-${Date.now()}.jpg`).catch((err) => window.alert(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ"))}
          className="flex h-9 items-center whitespace-nowrap rounded-full bg-white/15 px-3 hover:bg-white/25"
        >
          ⬇ บันทึก / แชร์
        </button>
        {/* มือถือ/แอปที่ติดตั้งไว้ไม่มีแท็บ — เปิดแท็บใหม่แล้วกลับมาไม่ได้ จึงมีเฉพาะบนคอม */}
        {!touch && (
          <a href={src} target="_blank" rel="noreferrer" className="flex h-9 items-center whitespace-nowrap px-2 underline">
            เปิดในแท็บใหม่
          </a>
        )}
        {onDelete && (
          <button onClick={() => onDelete(current)} className="flex h-9 items-center whitespace-nowrap rounded-full bg-white/15 px-3 hover:bg-white/25">
            ลบ
          </button>
        )}
        <button onClick={onClose} aria-label="ปิด" className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-white text-base font-semibold text-gray-900">
          ✕
        </button>
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          ref={stripRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.clientWidth) show(Math.min(last, Math.max(0, Math.round(el.scrollLeft / el.clientWidth))));
          }}
          className="flex h-full snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none]"
        >
          {images.map((m, i) => (
            <div key={m.id} className="h-full w-full flex-shrink-0 snap-center snap-always" onClick={onClose}>
              {/* โหลดเฉพาะรูปที่ดูอยู่กับรูปข้างๆ (ประหยัดเน็ตและฐานข้อมูล) */}
              {Math.abs(i - index) <= 1 && <Slide src={urlOf(m)} zoomed={zoomed && i === index} onToggle={() => setZoomed((z) => !z)} />}
            </div>
          ))}
        </div>
        {index > 0 && (
          <button onClick={() => go(-1)} aria-label="รูปก่อนหน้า" className={`${arrow} left-4`}>
            ‹
          </button>
        )}
        {index < last && (
          <button onClick={() => go(1)} aria-label="รูปถัดไป" className={`${arrow} right-4`}>
            ›
          </button>
        )}
      </div>
      <p className="flex-shrink-0 px-4 pb-5 pt-2 text-center text-xs text-white/60">
        {zoomed ? "แตะรูปเพื่อย่อให้พอดีจอ" : `${images.length > 1 ? "เลื่อนซ้าย-ขวาดูรูปอื่น · " : ""}แตะรูปเพื่อขยาย`}
      </p>
    </div>
  );
}

function Slide({ src, zoomed, onToggle }: { src: string; zoomed: boolean; onToggle: () => void }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <div className="flex h-full items-center justify-center px-8 text-center text-sm text-white/60">เปิดรูปไม่ได้ (รูปนี้อาจหมดอายุแล้ว)</div>;
  return (
    <div className={`h-full px-4 ${zoomed ? "overflow-auto overscroll-contain" : "flex items-center justify-center overflow-hidden"}`}>
      <img
        src={src}
        alt="รูปขนาดเต็ม"
        onError={() => setFailed(true)}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        className={zoomed ? "mx-auto h-auto w-[200%] max-w-none cursor-zoom-out md:w-full md:max-w-3xl" : "max-h-full max-w-full cursor-zoom-in object-contain"}
      />
    </div>
  );
}
