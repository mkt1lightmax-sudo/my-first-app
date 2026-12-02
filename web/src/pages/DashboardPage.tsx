import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { can } from "../lib/permissions";
import { api } from "../lib/api";
import { ClipboardIcon, CalculatorIcon, CalendarClockIcon, CalendarIcon, ChevronRightIcon } from "../components/icons";
import { APPOINTMENT_TYPE_LABELS, APPOINTMENT_TYPE_STYLES, ASSIGNEE_LABELS, dateKey, formatTime, isOverdue, type Appointment } from "../lib/appointments";

// หน้าแรก (ดูอย่างเดียว): หัวสีกรมท่า + ตัวเลขสรุป + เมนูลัด 4 การ์ด + คิวงานที่กำลังจะมาถึง 5 งาน
// งานที่เลยเวลาจบแล้วจะหายจากคิว ไปนับใน "ต้องปิดงาน" แทน — ปิดงานทำในหน้างาน

const QUEUE_SIZE = 5;

const menu = [
  { to: "/surveys/new", label: "แบบสำรวจ", icon: ClipboardIcon, tone: "navy" as const },
  { to: "/calculator", label: "คำนวณระบบ", icon: CalculatorIcon, tone: "red" as const },
  {
    to: "/appointments/new",
    label: "นัดหมาย",
    icon: CalendarClockIcon,
    tone: "navy" as const,
    permission: "appointments.create" as const, // เซลยังสร้างนัดไม่ได้ (ปิดชั่วคราว)
  },
  { to: "/calendar", label: "ปฏิทิน", icon: CalendarIcon, tone: "red" as const },
];

const tones = {
  navy: { icon: "bg-[#EEF0F7] text-brand-navy", text: "text-brand-navy" },
  red: { icon: "bg-[#FDF1F0] text-brand-red", text: "text-[#a3211c]" },
};

// ป้ายวันของงานในคิว: วันนี้ / พรุ่งนี้ / ศ. 5 ธ.ค.
function dayLabel(iso: string) {
  const d = new Date(iso);
  const key = dateKey(d);
  const now = new Date();
  const tmr = new Date(now);
  tmr.setDate(now.getDate() + 1);
  if (key === dateKey(now)) return "วันนี้";
  if (key === dateKey(tmr)) return "พรุ่งนี้";
  return d.toLocaleDateString("th-TH", { weekday: "short", day: "numeric", month: "short" });
}

function daysOf(a: Appointment) {
  const s = new Date(a.scheduled_start);
  const e = new Date(a.scheduled_end);
  return Math.round((new Date(e.getFullYear(), e.getMonth(), e.getDate()).getTime() - new Date(s.getFullYear(), s.getMonth(), s.getDate()).getTime()) / 86400000) + 1;
}

export default function DashboardPage() {
  const { staff } = useAuth();
  const [jobs, setJobs] = useState<Appointment[] | null>(null);
  const [unreadChats, setUnreadChats] = useState<number | null>(null);

  useEffect(() => {
    // งานที่ยังไม่จบ + ย้อนหลัง 60 วัน (สำหรับนับงานที่ต้องปิด)
    const from = new Date(Date.now() - 60 * 86400000).toISOString();
    api
      .get<{ ok: true; appointments: Appointment[] }>(`/appointments?from=${from}`)
      .then((d) => setJobs(d.appointments))
      .catch(() => setJobs([]));
    if (can(staff, "chat.view")) {
      api.get<{ ok: true; unread: number }>("/chat/unread-count").then((d) => setUnreadChats(d.unread)).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const now = Date.now();
  const upcoming = (jobs ?? [])
    .filter((a) => a.status === "scheduled" && new Date(a.scheduled_end).getTime() >= now)
    .sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start));
  const toClose = (jobs ?? []).filter((a) => isOverdue(a, now)).length;
  const todayLabel = new Date().toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "long" });

  const stats = [
    { label: "งานรอทำ", value: upcoming.length, to: "/appointments", color: "text-brand-navy" },
    { label: "ต้องปิดงาน", value: toClose, to: "/appointments", color: toClose ? "text-[#C2711F]" : "text-gray-400" },
    ...(unreadChats !== null
      ? [{ label: "แชทใหม่", value: unreadChats, to: "/chat", color: unreadChats ? "text-brand-red" : "text-gray-400" }]
      : []),
  ];

  return (
    <div className="mx-auto max-w-xl">
      {/* หัวสีกรมท่า */}
      <div className="-mx-4 -mt-5 bg-brand-navy px-5 pb-14 pt-6 text-white md:mx-0 md:mt-0 md:rounded-3xl">
        <div className="text-sm text-white/70">{todayLabel}</div>
        <div className="text-2xl font-semibold">สวัสดีค่ะ{staff ? ` ${staff.name}` : ""}</div>
      </div>

      {/* ตัวเลขสรุป (ลอยทับหัว) */}
      <div
        className="relative mx-1 -mt-10 grid rounded-2xl bg-white py-3 text-center shadow-sm ring-1 ring-gray-100"
        style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}
      >
        {stats.map((s, i) => (
          <Link key={s.label} to={s.to} className={`px-1 ${i > 0 ? "border-l border-gray-100" : ""}`}>
            <div className={`text-2xl font-semibold ${s.color}`}>{jobs || s.label === "แชทใหม่" ? s.value : "–"}</div>
            <div className="text-xs text-gray-500">{s.label}</div>
          </Link>
        ))}
      </div>

      {/* เมนูลัด */}
      <div className="mt-4 grid grid-cols-2 gap-2.5">
        {menu
          .filter((m) => !m.permission || can(staff, m.permission))
          .map((m) => (
            <Link
              key={m.to}
              to={m.to}
              className="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-gray-100 transition active:scale-[0.98] md:hover:ring-gray-200"
            >
              <span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl ${tones[m.tone].icon}`}>
                <m.icon className="h-5 w-5" />
              </span>
              <span className={`text-[15px] font-semibold ${tones[m.tone].text}`}>{m.label}</span>
            </Link>
          ))}
      </div>

      {/* คิวงานที่กำลังจะมาถึง */}
      <div className="mt-5 mb-2 flex items-baseline justify-between">
        <h2 className="text-base font-semibold text-brand-navy">คิวงานที่กำลังจะมาถึง</h2>
        <Link to="/appointments" className="text-sm text-brand-navy">
          ดูทั้งหมด ›
        </Link>
      </div>
      {jobs && upcoming.length === 0 && (
        <p className="rounded-2xl bg-white p-4 text-center text-sm text-gray-400 ring-1 ring-gray-100">ยังไม่มีงานที่กำลังจะมาถึง</p>
      )}
      <div className="space-y-2">
        {upcoming.slice(0, QUEUE_SIZE).map((a) => {
          const started = new Date(a.scheduled_start).getTime() <= now;
          const mine = a.assigned_staff_id === staff?.id;
          const days = daysOf(a);
          const isToday = dayLabel(a.scheduled_start) === "วันนี้";
          return (
            <Link
              key={a.id}
              to={`/appointments/${a.id}/edit`}
              className="flex items-center gap-3 rounded-2xl bg-white p-3 ring-1 ring-gray-100 transition active:scale-[0.99] md:hover:ring-gray-200"
            >
              <div className="w-14 flex-shrink-0 text-center">
                <div className={`text-xs ${isToday ? "font-medium text-[#4C6B57]" : "text-gray-500"}`}>{dayLabel(a.scheduled_start)}</div>
                <div className="text-[15px] font-semibold text-brand-navy">{formatTime(a.scheduled_start)}</div>
              </div>
              <div className={`min-w-0 flex-1 border-l-[3px] pl-3 ${APPOINTMENT_TYPE_STYLES[a.type].bar}`}>
                <div className="truncate text-[15px] font-medium text-gray-900">{a.customer_name}</div>
                <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-gray-500">
                  <span>{APPOINTMENT_TYPE_LABELS[a.type]}</span>
                  {days > 1 && <span>· {days} วัน</span>}
                  <span>
                    · {ASSIGNEE_LABELS[a.type]} {a.assigned_staff_name || "ยังไม่ระบุ"}
                  </span>
                  {mine && <span className="font-medium text-brand-navy">· ของคุณ</span>}
                  {started && <span className="rounded-md bg-[#EDF4EF] px-1.5 text-[#4C6B57]">กำลังทำ</span>}
                </div>
              </div>
              <ChevronRightIcon className="h-5 w-5 flex-shrink-0 text-gray-300" />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
