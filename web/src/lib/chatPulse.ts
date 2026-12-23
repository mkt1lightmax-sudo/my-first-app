import { api } from "./api";

// ตัวเช็กแชทรวม — ทั้งแอปยิงคำขอเล็กๆ ตัวเดียว แล้วแจกผลให้ทุกหน้าที่เปิดอยู่
// คำตอบมีแค่ "รหัสเวอร์ชัน" ของรายชื่อ/ห้องแชท: รหัสเปลี่ยน = มีอะไรใหม่ หน้านั้นค่อยโหลดชุดเต็ม
// (เดิมหน้าแชทโหลดทั้งชุดซ้ำทุก 5-10 วินาที แม้ไม่มีอะไรใหม่ — กินโควตา Vercel)
export type Pulse = {
  unread: number;
  latest: string | null;
  list: string; // เวอร์ชันของรายชื่อแชท
  conv: number | null; // ห้องที่ถามไป
  thread: string | null; // เวอร์ชันของห้องนั้น
  typing: Record<number, string>; // ห้องที่คนอื่นในทีมกำลังพิมพ์ตอบ
};
// fast = อยู่หน้าแชท / conv = ห้องที่เปิดอยู่ / onPulse(null) = เช็กไม่สำเร็จ (เช่น เน็ตหลุด)
type Sub = { fast?: boolean; conv?: number; onPulse: (p: Pulse | null) => void };

const FAST_MS = 5000; // อยู่หน้าแชท
const SLOW_MS = 15000; // หน้าอื่น (แค่ตัวเลขยังไม่อ่าน + เสียงเตือน)
const IDLE_MS = 30000; // ไม่มีใครแตะหน้าจอนาน
const IDLE_AFTER = 5 * 60 * 1000;
const HUNG_MS = 20000; // คำขอค้างนานเกินนี้ถือว่าหลุด ให้เช็กรอบใหม่ได้
export const FULL_RELOAD_MS = 5 * 60 * 1000; // กันพลาด: โหลดชุดเต็มอย่างน้อยทุก 5 นาที

const subs = new Set<Sub>();
let timer: ReturnType<typeof setTimeout> | undefined;
let lastTick = 0;
let running = 0; // เลขรอบที่กำลังเช็ก (0 = ว่าง)
let round = 0;
let lastActive = Date.now();

const visible = () => document.visibilityState === "visible";
const idle = () => Date.now() - lastActive > IDLE_AFTER;

function schedule() {
  clearTimeout(timer);
  if (!subs.size || !visible()) return;
  const every = idle() ? IDLE_MS : [...subs].some((s) => s.fast) ? FAST_MS : SLOW_MS;
  timer = setTimeout(tick, Math.max(300, lastTick + every - Date.now()));
}

async function tick() {
  if (!subs.size || !visible()) return;
  if (running && Date.now() - lastTick < HUNG_MS) return schedule();
  const mine = ++round;
  running = mine;
  lastTick = Date.now();
  schedule();
  const conv = [...subs].find((s) => s.conv)?.conv;
  const p = await api.get<Pulse>(`/chat/pulse${conv ? `?conv=${conv}` : ""}`).catch(() => null);
  if (running !== mine) return; // รอบนี้ค้างจนมีรอบใหม่แทนแล้ว
  running = 0;
  for (const s of [...subs]) s.onPulse(p);
}

function onActivity() {
  const was = idle();
  lastActive = Date.now();
  if (was) void tick(); // กลับมาใช้งาน → เช็กทันที
}

function onVisibility() {
  if (visible()) {
    lastActive = Date.now();
    void tick();
  } else clearTimeout(timer);
}

const EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;
function listen(on: boolean) {
  const f = on ? "addEventListener" : "removeEventListener";
  for (const e of EVENTS) window[f](e, onActivity, { capture: true, passive: true } as AddEventListenerOptions);
  document[f]("visibilitychange", onVisibility);
}

// คืนค่าฟังก์ชันสำหรับหยุด (ใช้ใน cleanup ของ useEffect)
export function subscribeChatPulse(sub: Sub): () => void {
  subs.add(sub);
  if (subs.size === 1) {
    lastActive = Date.now();
    listen(true);
    void tick();
  } else schedule();
  return () => {
    subs.delete(sub);
    if (!subs.size) listen(false);
    schedule();
  };
}
