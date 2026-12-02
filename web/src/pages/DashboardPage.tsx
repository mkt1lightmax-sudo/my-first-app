import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { can } from "../lib/permissions";
import { api, ApiError } from "../lib/api";
import { ClipboardIcon, CalculatorIcon, CalendarClockIcon, CalendarIcon, ChevronRightIcon } from "../components/icons";
import {
  APPOINTMENT_TYPE_LABELS,
  APPOINTMENT_TYPE_STYLES,
  formatJobRange,
  jobPeople,
  surveyFeeBadge,
  dateKey,
  isOverdue,
  type Appointment,
} from "../lib/appointments";

const actionCards = [
  {
    to: "/surveys/new",
    label: "แบบสำรวจ",
    subtitle: "กรอกข้อมูลลูกค้าและหน้างาน",
    icon: ClipboardIcon,
    tone: "navy" as const,
  },
  {
    to: "/calculator",
    label: "คำนวณระบบ",
    subtitle: "ขนาดระบบ ราคา และภาพนำเสนอ",
    icon: CalculatorIcon,
    tone: "red" as const,
  },
  {
    to: "/appointments/new",
    permission: "appointments.create" as const, // เซลยังสร้างนัดไม่ได้ (ปิดชั่วคราว)
    label: "นัดหมาย",
    subtitle: "สำรวจและติดตั้ง",
    icon: CalendarClockIcon,
    tone: "navy" as const,
  },
  {
    to: "/calendar",
    label: "ปฏิทิน",
    subtitle: "ดูตารางงานทั้งหมด",
    icon: CalendarIcon,
    tone: "red" as const,
  },
];

const toneClasses = {
  navy: { bg: "bg-brand-navy/5", text: "text-brand-navy" },
  red: { bg: "bg-brand-red/5", text: "text-brand-red" },
};

// งาน 1 รายการ (ใช้ในหน้าแรก)
function JobRow({ a, mine, overdue, onClose }: { a: Appointment; mine: boolean; overdue?: boolean; onClose?: (a: Appointment) => void }) {
  return (
    <div className={`overflow-hidden rounded-lg border border-l-4 ${APPOINTMENT_TYPE_STYLES[a.type].bar}`}>
      <Link to={`/appointments/${a.id}/edit`} className="flex items-center justify-between p-3 hover:bg-gray-50">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-gray-900">{a.customer_name}</span>
            {mine && <span className="rounded-full bg-brand-navy px-2 py-0.5 text-[11px] font-medium text-white">งานของคุณ</span>}
            {overdue && <span className="rounded-full bg-[#FBEFE3] px-2 py-0.5 text-[11px] font-medium text-[#9A5B23]">เลยกำหนด</span>}
          </div>
          <div className="mt-1 text-xs text-gray-500">
            <span className={`mr-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${APPOINTMENT_TYPE_STYLES[a.type].badge}`}>{APPOINTMENT_TYPE_LABELS[a.type]}</span>
            {formatJobRange(a)}
          </div>
          <div className="mt-0.5 text-xs text-gray-500">{jobPeople(a)}</div>
          {surveyFeeBadge(a) && (
            <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${surveyFeeBadge(a)!.className}`}>{surveyFeeBadge(a)!.text}</span>
          )}
        </div>
        <ChevronRightIcon className="h-5 w-5 flex-shrink-0 text-gray-300" />
      </Link>
      {overdue && onClose && (
        <button onClick={() => onClose(a)} className="w-full border-t border-gray-100 py-2 text-sm font-medium text-[#4C6B57] hover:bg-[#EDF4EF]">
          ✓ ปิดงาน (เสร็จสิ้น)
        </button>
      )}
    </div>
  );
}

export default function DashboardPage() {
  const { staff } = useAuth();
  const canClose = can(staff, "appointments.editAny");
  const [jobs, setJobs] = useState<Appointment[] | null>(null);
  const [unreadChats, setUnreadChats] = useState<number | null>(null);

  function load() {
    // ดึงงานที่ยังไม่จบ + ย้อนหลัง 60 วัน (พอสำหรับงานเลยกำหนด)
    const from = new Date(Date.now() - 60 * 86400000).toISOString();
    api
      .get<{ ok: true; appointments: Appointment[] }>(`/appointments?from=${from}`)
      .then((d) => setJobs(d.appointments))
      .catch(() => setJobs([]));
  }

  useEffect(() => {
    load();
    if (can(staff, "chat.view")) {
      api.get<{ ok: true; unread: number }>("/chat/unread-count").then((d) => setUnreadChats(d.unread)).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const today = dateKey(new Date());
  const tmr = new Date();
  tmr.setDate(tmr.getDate() + 1);
  const tomorrow = dateKey(tmr);
  // งานที่ครอบคลุมวันนั้น (รวมงานหลายวัน) ไม่นับที่ยกเลิก — ทุกคนเห็นรวม, งานตัวเองมีป้าย
  const onDay = (key: string) =>
    (jobs ?? [])
      .filter((a) => a.status !== "cancelled" && dateKey(new Date(a.scheduled_start)) <= key && dateKey(new Date(a.scheduled_end)) >= key)
      .sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start));
  const todayJobs = onDay(today);
  const tomorrowJobs = onDay(tomorrow);
  const overdue = (jobs ?? []).filter((a) => isOverdue(a) && !todayJobs.includes(a)).sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start));

  async function closeJob(a: Appointment) {
    if (!window.confirm(`ปิดงาน "${a.customer_name}" เป็น "เสร็จสิ้น"?`)) return;
    try {
      await api.patch(`/appointments/${a.id}`, { status: "completed" });
      load();
    } catch (err) {
      window.alert(err instanceof ApiError ? err.message : "ปิดงานไม่สำเร็จ");
    }
  }

  const todayLabel = new Date().toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "long" });

  return (
    <div>
      <h1 className="text-2xl font-bold text-brand-navy">สวัสดีค่ะ{staff ? ` ${staff.name}` : ""}</h1>
      <p className="mt-1 text-gray-500">{todayLabel}</p>

      {/* สรุปสั้น */}
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        <Link to="/appointments" className="rounded-2xl bg-white p-3 ring-1 ring-gray-100">
          <div className="text-2xl font-semibold text-brand-navy">{jobs ? todayJobs.length : "–"}</div>
          <div className="text-xs text-gray-500">งานวันนี้</div>
        </Link>
        <Link to="/appointments" className={`rounded-2xl p-3 ring-1 ${overdue.length ? "bg-[#FBEFE3] ring-[#F0D9C2]" : "bg-white ring-gray-100"}`}>
          <div className={`text-2xl font-semibold ${overdue.length ? "text-[#9A5B23]" : "text-gray-400"}`}>{jobs ? overdue.length : "–"}</div>
          <div className="text-xs text-gray-500">ต้องปิดงาน</div>
        </Link>
        {unreadChats !== null ? (
          <Link to="/chat" className="rounded-2xl bg-white p-3 ring-1 ring-gray-100">
            <div className={`text-2xl font-semibold ${unreadChats ? "text-brand-red" : "text-gray-400"}`}>{unreadChats}</div>
            <div className="text-xs text-gray-500">แชทยังไม่อ่าน</div>
          </Link>
        ) : (
          <Link to="/calendar" className="rounded-2xl bg-white p-3 ring-1 ring-gray-100">
            <div className="text-2xl font-semibold text-gray-400">{jobs ? tomorrowJobs.length : "–"}</div>
            <div className="text-xs text-gray-500">งานพรุ่งนี้</div>
          </Link>
        )}
      </div>

      {/* งานวันนี้ */}
      <section className="mt-5 rounded-2xl border bg-white p-4">
        <h2 className="mb-3 font-medium text-gray-900">งานวันนี้ ({todayJobs.length})</h2>
        {jobs && todayJobs.length === 0 && <p className="text-sm text-gray-400">วันนี้ไม่มีงาน</p>}
        <div className="space-y-2">
          {todayJobs.map((a) => (
            <JobRow key={a.id} a={a} mine={a.assigned_staff_id === staff?.id} overdue={isOverdue(a)} onClose={canClose ? closeJob : undefined} />
          ))}
        </div>
      </section>

      {/* งานค้างต้องปิด */}
      {overdue.length > 0 && (
        <section className="mt-4 rounded-2xl border border-[#F0D9C2] bg-white p-4">
          <h2 className="mb-1 font-medium text-[#9A5B23]">⚠️ ต้องปิดงาน ({overdue.length})</h2>
          <p className="mb-3 text-xs text-gray-500">เลยเวลาแล้วแต่ยังไม่ได้เปลี่ยนเป็นเสร็จสิ้นหรือยกเลิก</p>
          <div className="space-y-2">
            {overdue.slice(0, 5).map((a) => (
              <JobRow key={a.id} a={a} mine={a.assigned_staff_id === staff?.id} overdue onClose={canClose ? closeJob : undefined} />
            ))}
          </div>
          {overdue.length > 5 && (
            <Link to="/appointments" className="mt-2 block text-center text-sm text-brand-navy">
              ดูทั้งหมด {overdue.length} งาน ›
            </Link>
          )}
        </section>
      )}

      {/* งานพรุ่งนี้ */}
      <section className="mt-4 rounded-2xl border bg-white p-4">
        <h2 className="mb-3 font-medium text-gray-900">งานพรุ่งนี้ ({tomorrowJobs.length})</h2>
        {jobs && tomorrowJobs.length === 0 && <p className="text-sm text-gray-400">พรุ่งนี้ยังไม่มีงาน</p>}
        <div className="space-y-2">
          {tomorrowJobs.map((a) => (
            <JobRow key={a.id} a={a} mine={a.assigned_staff_id === staff?.id} />
          ))}
        </div>
      </section>

      {/* ปุ่มลัด */}
      <h2 className="mt-6 mb-2 text-sm font-medium text-gray-500">ทางลัด</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {actionCards.filter((card) => !card.permission || can(staff, card.permission)).map((card) => {
          const tone = toneClasses[card.tone];
          return (
            <Link
              key={card.to}
              to={card.to}
              className={`flex items-center gap-3 rounded-2xl ${tone.bg} p-3 transition hover:brightness-95`}
            >
              <card.icon className={`h-7 w-7 flex-shrink-0 ${tone.text}`} />
              <div className="min-w-0">
                <div className={`text-sm font-semibold ${tone.text}`}>{card.label}</div>
                <div className="truncate text-xs text-gray-500">{card.subtitle}</div>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
