import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { can } from "../lib/permissions";
import { api } from "../lib/api";
import { ClipboardIcon, CalculatorIcon, CalendarClockIcon, CalendarIcon, ChevronRightIcon } from "../components/icons";
import { APPOINTMENT_TYPE_LABELS, APPOINTMENT_TYPE_STYLES, formatJobRange, isOverdue, jobPeople, surveyFeeBadge, type Appointment } from "../lib/appointments";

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

export default function DashboardPage() {
  const { staff } = useAuth();
  const [jobs, setJobs] = useState<Appointment[] | null>(null);

  useEffect(() => {
    // งานย้อนหลัง 60 วัน + อนาคต (ใช้ทั้งคิวงานและนับงานที่ต้องปิด)
    const from = new Date(Date.now() - 60 * 86400000).toISOString();
    api
      .get<{ ok: true; appointments: Appointment[] }>(`/appointments?from=${from}`)
      .then((d) => setJobs(d.appointments))
      .catch(() => setJobs([]));
  }, []);

  // คิวงาน 5 งานถัดไป — งานที่เลยเวลาจบแล้วหายจากรายการ (ไปนับใน "ต้องปิดงาน")
  const now = Date.now();
  const upcoming = jobs
    ? jobs
        .filter((a) => a.status === "scheduled" && new Date(a.scheduled_end).getTime() >= now)
        .sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start))
        .slice(0, 5)
    : null;
  const toClose = (jobs ?? []).filter((a) => isOverdue(a, now)).length;

  return (
    <div>
      <h1 className="text-2xl font-bold text-brand-navy">สวัสดีค่ะ{staff ? ` ${staff.name}` : ""}</h1>
      <p className="mt-1 text-gray-500">วันนี้ต้องการทำรายการอะไร?</p>

      <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3">
        {actionCards.filter((card) => !card.permission || can(staff, card.permission)).map((card) => {
          const tone = toneClasses[card.tone];
          return (
            <Link
              key={card.to}
              to={card.to}
              className={`flex flex-col items-start gap-3 rounded-2xl ${tone.bg} p-4 transition hover:brightness-95`}
            >
              <card.icon className={`h-9 w-9 ${tone.text}`} />
              <div>
                <div className={`font-semibold ${tone.text}`}>{card.label}</div>
                <div className="mt-0.5 text-xs text-gray-500">{card.subtitle}</div>
              </div>
            </Link>
          );
        })}
      </div>

      {/* เตือนงานที่เลยเวลาแล้วแต่ยังไม่ปิด (ขึ้นเฉพาะตอนมี) */}
      {toClose > 0 && (
        <Link
          to="/appointments"
          className="mt-5 flex items-center justify-between rounded-2xl border border-[#F0D9C2] bg-[#FBEFE3] px-4 py-3 text-sm text-[#9A5B23]"
        >
          <span>⚠️ มีงานต้องปิด {toClose} งาน</span>
          <span>›</span>
        </Link>
      )}

      <div className="mt-5 rounded-2xl border bg-white p-4">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="font-medium text-gray-900">งานที่กำลังจะมาถึง</h2>
          <Link to="/appointments" className="text-sm text-brand-navy">
            ดูทั้งหมด ›
          </Link>
        </div>
        {upcoming && upcoming.length === 0 && <p className="text-sm text-gray-400">ยังไม่มีนัดหมายที่กำลังจะมาถึง</p>}
        <div className="space-y-2">
          {upcoming?.map((a) => (
            <Link key={a.id} to={`/appointments/${a.id}/edit`} className={`flex items-center justify-between rounded-lg border border-l-4 p-3 hover:bg-gray-50 ${APPOINTMENT_TYPE_STYLES[a.type].bar}`}>
              <div>
                <div className="font-medium text-gray-900">{a.customer_name}</div>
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
          ))}
        </div>
      </div>
    </div>
  );
}
