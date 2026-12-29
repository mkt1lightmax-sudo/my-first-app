import { useCallback, useEffect, useRef, useState } from "react";
import type { Shot } from "./photoFolders";

type Pending<S> = S & { failed?: string };

// ส่งรูปทีละใบอยู่เบื้องหลัง ถ่ายต่อได้เลย — ส่งไม่ผ่านจะค้างไว้ให้กดส่งใหม่ (เน็ตกลับมา = ส่งใหม่เอง)
export function useShotQueue<S extends Shot>(upload: (s: S) => Promise<void>) {
  const [pending, setPending] = useState<Pending<S>[]>([]);
  const uploadRef = useRef(upload);
  uploadRef.current = upload;
  const queue = useRef<S[]>([]);
  const sending = useRef(false);

  const send = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    for (let s = queue.current.shift(); s; s = queue.current.shift()) {
      const shot = s;
      try {
        await uploadRef.current(shot);
        setPending((l) => l.filter((p) => p.key !== shot.key));
      } catch (e) {
        const msg = e instanceof TypeError ? "ไม่มีสัญญาณเน็ต" : e instanceof Error ? e.message : "ส่งไม่สำเร็จ";
        setPending((l) => l.map((p) => (p.key === shot.key ? { ...p, failed: msg } : p)));
      }
    }
    sending.current = false;
  }, []);

  const add = useCallback(
    (s: S) => {
      setPending((l) => [s, ...l]);
      queue.current.push(s);
      void send();
    },
    [send]
  );

  const failed = pending.filter((p) => p.failed);
  const failedRef = useRef(failed);
  failedRef.current = failed;
  const retry = useCallback(() => {
    const again = failedRef.current.filter((p) => !queue.current.some((s) => s.key === p.key));
    if (!again.length) return;
    queue.current.push(...again);
    setPending((l) => l.map((p) => (again.some((a) => a.key === p.key) ? { ...p, failed: undefined } : p)));
    void send();
  }, [send]);

  useEffect(() => {
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [retry]);
  useEffect(() => {
    if (!pending.length) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending.length]);

  // ก่อนออกจากหน้า: ถามถ้ายังมีรูปค้าง — คืน true = ออกได้
  const canLeave = () => !pending.length || window.confirm("ยังมีรูปที่ส่งไม่เสร็จ ออกแล้วรูปที่ส่งไม่ผ่านจะหาย ออกเลยไหม?");
  return { pending, failed, add, retry, canLeave };
}
