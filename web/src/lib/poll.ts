// เช็กข้อมูลซ้ำทุก ms มิลลิวินาที เฉพาะตอนที่หน้าจอเปิดดูอยู่
// ย่อหน้าต่าง/สลับแท็บ/ล็อกจอ → หยุดเช็ก (ให้ฐานข้อมูลได้พัก ประหยัดโควตา)
// กลับมาดูหน้าจอ → เช็กทันที แล้วเช็กต่อตามรอบ
// คืนค่าฟังก์ชันสำหรับหยุด (ใช้ใน cleanup ของ useEffect)
export function pollWhileVisible(fn: () => unknown, ms: number): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const start = () => {
    if (timer === null) timer = setInterval(fn, ms);
  };
  const stop = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const onChange = () => {
    if (document.visibilityState === "visible") {
      fn();
      start();
    } else stop();
  };
  if (document.visibilityState === "visible") start();
  document.addEventListener("visibilitychange", onChange);
  return () => {
    stop();
    document.removeEventListener("visibilitychange", onChange);
  };
}
