import { useEffect, useState } from "react";
import type { ChatMessage } from "../../lib/chat";
import { useBackToClose } from "../../lib/useBackToClose";
import { mediaUrl, saveMedia } from "./mediaActions";
import PdfPages from "./PdfPages";

// เปิดไฟล์ในแชทโดยไม่ออกจากแอป — PDF แสดงในหน้านี้ทันที (คอมใช้ตัวอ่าน PDF ของเบราว์เซอร์ / มือถือวาดเองทุกหน้า)
// ไฟล์อื่น หรือ PDF ที่เปิดไม่ได้ = ปุ่มเปิดด้วยแอปของเครื่อง (เมนูแชร์ หรือดาวน์โหลด) แล้วกดย้อนกลับมาที่แชทได้
export default function FileViewer({ m, onClose }: { m: ChatMessage; onClose: () => void }) {
  useBackToClose(onClose);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const url = mediaUrl(m);
  const name = m.meta?.fileName || "ไฟล์แนบ";
  const isPdf = /\.pdf$/i.test(name);
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const [pdfFailed, setPdfFailed] = useState(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      setNote((await saveMedia(m)) || null);
    } catch (err) {
      setNote(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-gray-900" role="dialog" aria-label="ดูไฟล์">
      <div className="flex flex-shrink-0 items-center gap-2 p-3 text-white">
        <span className="min-w-0 flex-1 truncate text-sm">📄 {name}</span>
        <button onClick={save} disabled={busy} className="flex h-11 items-center whitespace-nowrap rounded-full bg-white/15 px-4 text-sm hover:bg-white/25 disabled:opacity-50">
          {busy ? "กำลังโหลด…" : touch ? "⬇ บันทึก / แชร์" : "⬇ ดาวน์โหลด"}
        </button>
        <button onClick={onClose} aria-label="ปิด" className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-white text-xl font-semibold text-gray-900">
          ✕
        </button>
      </div>
      {note && <p className="flex-shrink-0 px-4 pb-2 text-center text-xs text-white/70">{note}</p>}
      {isPdf && !touch ? (
        <iframe src={url} title={name} className="min-h-0 w-full flex-1 bg-white" />
      ) : isPdf && !pdfFailed ? (
        <PdfPages url={url} onFail={() => setPdfFailed(true)} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center text-white">
          <span className="text-6xl" aria-hidden>
            📄
          </span>
          <p className="break-all font-medium">{name}</p>
          {pdfFailed && <p className="text-sm text-white/70">เปิดไฟล์ในแอปไม่ได้ (ไฟล์อาจหมดอายุแล้ว)</p>}
          <button onClick={save} disabled={busy} className="rounded-full bg-white px-6 py-3 font-semibold text-gray-900 disabled:opacity-50">
            {busy ? "กำลังโหลด…" : "เปิดด้วยแอปในเครื่อง"}
          </button>
          <p className="text-xs text-white/60">ดูเสร็จแล้วกดย้อนกลับ จะกลับมาที่แชทนี้</p>
        </div>
      )}
    </div>
  );
}
