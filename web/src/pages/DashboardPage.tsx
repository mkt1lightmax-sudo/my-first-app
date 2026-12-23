import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { can, isOwner } from "../lib/permissions";
import { api } from "../lib/api";
import { CameraIcon, ClipboardIcon, CalculatorIcon, CalendarClockIcon, CalendarIcon, ChevronRightIcon, DocumentIcon } from "../components/icons";
import { typeLabelWithCategory, APPOINTMENT_TYPE_STYLES, formatJobRange, isOverdue, jobPeople, surveyFeeBadge, type Appointment } from "../lib/appointments";

const actionCards = [
  {
    to: "/photos",
    permission: "photos.use" as const,
    crewOnly: true, // ช่างใช้บ่อยสุด — เจ้าของเปิดจากเมนูรูปคนมุมขวาบน
    label: "รูปหน้างาน",
    subtitle: "ถ่ายรูปมีเวลาและพิกัด",
    icon: CameraIcon,
    tone: "red" as const,
  },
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
    to: "/quotes",
    permission: "quotes.view" as const,
    label: "ใบเสนอราคา",
    subtitle: "รายการใบเสนอราคา",
    icon: DocumentIcon,
    tone: "navy" as const,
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
  const canChat = can(staff, "chat.view");
  const [chatUnread, setChatUnread] = useState<number | null>(null);

  useEffect(() => {
    if (!canChat) return;
    api
      .get<{ ok: true; unread: number }>("/chat/unread-count")
      .then((d) => setChatUnread(d.unread))
      .catch(() => setChatUnread(0));
  }, [canChat]);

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
  const toClose = (jobs ?? []).filter((a) => isOverdue(a, now)).length;
  const pending = jobs
    ? jobs
        .filter((a) => a.status === "scheduled" && new Date(a.scheduled_end).getTime() >= now)
        .sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start))
    : null;
  const upcoming = pending ? pending.slice(0, 5) : null;
  const today = new Date().toLocaleDateString("th-TH", { weekday: "short", day: "numeric", month: "short" });

  const menu = actionCards.filter((card) => (!card.permission || can(staff, card.permission)) && !(card.crewOnly && isOwner(staff)));

  const stats = [
    { key: "pending", label: "รอทำ", value: pending?.length, to: "/appointments", alert: false, color: "text-brand-navy" },
    { key: "close", label: "ต้องปิด", value: jobs ? toClose : undefined, to: "/appointments", alert: toClose > 0, color: "text-[#9A5B23]" },
    ...(canChat
      ? [{ key: "chat", label: "แชทใหม่", value: chatUnread ?? undefined, to: "/chat", alert: false, color: chatUnread ? "text-brand-red" : "text-gray-400" }]
      : []),
  ];

  return (
    <div>
      <p className="text-xs text-gray-400">{today}</p>
      <h1 className="text-xl font-bold text-brand-navy">สวัสดีค่ะ{staff ? ` ${staff.name}` : ""}</h1>

      {/* ตัวเลขสรุปแถวบาง — กดไปหน้านั้นได้ / "ต้องปิด" เป็นสีส้มอ่อนเฉพาะตอนมีงานค้าง */}
      <div className={`mt-3 grid gap-2 ${stats.length === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
        {stats.map((st) => (
          <Link
            key={st.key}
            to={st.to}
            className={`flex items-center justify-between rounded-xl border px-3 py-2 ${
              st.alert ? "border-[#F0D9C2] bg-[#FBEFE3]" : "border-gray-200 bg-white"
            }`}
          >
            <span className={`text-xs ${st.alert ? "text-[#9A5B23]" : "text-gray-500"}`}>{st.label}</span>
            <span className={`text-base font-semibold ${st.key === "close" && !st.alert ? "text-gray-400" : st.color}`}>
              {st.value ?? "–"}
            </span>
          </Link>
        ))}
      </div>

      {/* เมนูแถวเดียว (สีเดิม) */}
      <div className={`mt-4 grid gap-2 ${menu.length >= 5 ? "grid-cols-5" : menu.length === 3 ? "grid-cols-3" : "grid-cols-4"}`}>
        {menu.map((card) => {
          const tone = toneClasses[card.tone];
          return (
            <Link key={card.to} to={card.to} className="flex flex-col items-center gap-1 text-center">
              <span className={`flex h-14 w-full items-center justify-center rounded-2xl ${tone.bg} transition hover:brightness-95`}>
                <card.icon className={`h-7 w-7 ${tone.text}`} />
              </span>
              <span className="text-xs text-gray-600">{card.label}</span>
            </Link>
          );
        })}
      </div>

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
                  <span className={`mr-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${APPOINTMENT_TYPE_STYLES[a.type].badge}`}>{typeLabelWithCategory(a.type, a.category)}</span>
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
