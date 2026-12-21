import { useEffect, useRef } from "react";

// หน้าเต็มจอที่ซ้อนบนหน้าเดิม (ดูรูป/ดูไฟล์): ปัดขอบจอหรือกดย้อนกลับของมือถือ = ปิดหน้านี้ ไม่ใช่ออกจากห้องแชท
// เปิด → เพิ่มประวัติ 1 ขั้น (URL เดิม) / ย้อนกลับ → ปิด / กดปิดเอง → ถอยประวัติขั้นนั้นออก
export function useBackToClose(onClose: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const marker = Math.random().toString(36).slice(2);
    window.history.pushState({ ...window.history.state, __overlay: marker }, "");
    const onPop = () => closeRef.current();
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (window.history.state?.__overlay === marker) window.history.back();
    };
  }, []);
}
