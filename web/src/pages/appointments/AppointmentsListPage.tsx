import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import {
  APPOINTMENT_TYPES,
  APPOINTMENT_TYPE_LABELS,
  APPOINTMENT_TYPE_STYLES,
  isAssignedTo,
  jobPeople,
  photoBadge,
  surveyFeeBadge,
  APPOINTMENT_STATUS_LABELS,
  APPOINTMENT_STATUS_COLORS,
  formatJobRange,
  typeLabelWithCategory,
  DEFAULT_CATEGORY,
  dateKey,
  isOverdue,
  dayHeading,
  type Appointment,
  type AppointmentType,
} from "../../lib/appointments";
import { ChevronRightIcon } from "../../components/icons";
import { useAuth } from "../../context/AuthContext";
import { can } from "../../lib/permissions";

type Tab = "upcoming" | "overdue" | "done";

export default function AppointmentsListPage() {
  const { staff } = useAuth();
  // ปิดงานได้: แอดมิน / ผู้ช่วยแอดมิน / เจ้าของ หรือคนที่ได้รับมอบหมายงานนั้น
  const canCloseJob = (a: Appointment) => can(staff, "appointments.editAny") || isAssignedTo(a, staff?.id);
  const [appointments, setAppointments] = useState<Appointment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("upcoming");
  const [type, setType] = useState<AppointmentType | "">("");
  const [mine, setMine] = useState(false);
  const [category, setCategory] = useState("");
  const [closingId, setClosingId] = useState<number | null>(null);

  function load() {
    api
      .get<{ ok: true; appointments: Appointment[] }>("/appointments")
      .then((data) => setAppointments(data.appointments))
      .catch(() => setError("โหลดรายการนัดหมายไม่สำเร็จ"));
  }
  useEffect(load, []);

  // แยกแท็บ + กรอง + เรียง
  const { counts, groups } = useMemo(() => {
    const now = Date.now();
    const all = (appointments ?? []).filter((a) => (!type || a.type === type) && (!category || (a.category || DEFAULT_CATEGORY) === category) && (!mine || isAssignedTo(a, staff?.id)));
    const byTab: Record<Tab, Appointment[]> = {
      upcoming: all.filter((a) => a.status === "scheduled" && !isOverdue(a, now)).sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start)),
      overdue: all.filter((a) => isOverdue(a, now)).sort((a, b) => a.scheduled_start.localeCompare(b.scheduled_start)),
      done: all.filter((a) => a.status !== "scheduled").sort((a, b) => b.scheduled_start.localeCompare(a.scheduled_start)),
    };
    // จัดกลุ่มตามวันเริ่มงาน
    const g: { key: string; items: Appointment[] }[] = [];
    for (const a of byTab[tab]) {
      const key = dateKey(new Date(a.scheduled_start));
      if (g.at(-1)?.key !== key) g.push({ key, items: [] });
      g.at(-1)!.items.push(a);
    }
    return { counts: { upcoming: byTab.upcoming.length, overdue: byTab.overdue.length, done: byTab.done.length }, groups: g };
  }, [appointments, tab, type, category, mine, staff?.id]);
  // ตัวกรอง "งานเกี่ยวกับ" แสดงเฉพาะเมื่อมีงานมากกว่า 1 หมวด
  const categoryOptions = useMemo(() => [...new Set((appointments ?? []).map((a) => a.category || DEFAULT_CATEGORY))], [appointments]);

  // ปิดงานเร็ว (แอดมิน / ผู้ช่วยแอดมิน)
  async function closeJob(a: Appointment, status: "completed" | "cancelled") {
    const label = status === "completed" ? "เสร็จสิ้น" : "ยกเลิก";
    if (!window.confirm(`เปลี่ยนงาน "${a.customer_name}" เป็น "${label}"?`)) return;
    setClosingId(a.id);
    try {
      await api.post(`/appointments/${a.id}/close`, { status });
      load();
    } catch (err) {
      window.alert(err instanceof ApiError ? err.message : "เปลี่ยนสถานะไม่สำเร็จ");
    } finally {
      setClosingId(null);
    }
  }

  const tabs: { value: Tab; label: string; count: number; warn?: boolean }[] = [
    { value: "upcoming", label: "กำลังจะถึง", count: counts.upcoming },
    { value: "overdue", label: "เลยกำหนด", count: counts.overdue, warn: true },
    { value: "done", label: "เสร็จ/ยกเลิก", count: counts.done },
  ];

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold text-gray-900">งาน / นัดหมาย</h1>
        {can(staff, "appointments.create") && (
          <Link to="/appointments/new" className="rounded-lg bg-brand-navy px-3 py-2 text-sm font-medium text-white hover:bg-brand-navy-light">
            + สร้างใหม่
          </Link>
        )}
      </div>

      {/* แท็บ */}
      <div className="mb-3 flex gap-1 rounded-2xl bg-gray-200/70 p-1">
        {tabs.map((t) => (
          <button
            key={t.value}
            onClick={() => setTab(t.value)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2 text-sm font-medium transition ${
              tab === t.value ? "bg-white text-brand-navy shadow-sm" : "text-gray-500"
            }`}
          >
            {t.label}
            {t.count > 0 && (
              <span
                className={`rounded-full px-1.5 text-xs ${
                  t.warn ? "bg-[#FBEFE3] text-[#9A5B23]" : tab === t.value ? "bg-brand-navy text-white" : "bg-gray-300/80 text-gray-600"
                }`}
              >
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ตัวกรอง */}
      <div className="no-scrollbar -mx-4 mb-4 flex items-center gap-1.5 overflow-x-auto px-4 text-sm">
        {(["", ...APPOINTMENT_TYPES] as const).map((t) => (
          <button
            key={t || "all"}
            onClick={() => setType(t)}
            className={`flex-shrink-0 rounded-full px-3 py-1 ${type === t ? "bg-brand-navy text-white" : "bg-white text-gray-600 ring-1 ring-gray-200"}`}
          >
            {t ? APPOINTMENT_TYPE_LABELS[t] : "ทุกประเภท"}
          </button>
        ))}
        <button
          onClick={() => setMine((v) => !v)}
          className={`flex-shrink-0 rounded-full px-3 py-1 ${mine ? "bg-brand-navy text-white" : "bg-white text-gray-600 ring-1 ring-gray-200"}`}
        >
          {mine ? "✓ " : ""}งานของฉัน
        </button>
      </div>
      {categoryOptions.length > 1 && (
        <div className="no-scrollbar -mx-4 mb-3 flex items-center gap-1.5 overflow-x-auto px-4 text-xs">
          {["", ...categoryOptions].map((c) => (
            <button
              key={c || "all"}
              onClick={() => setCategory(c)}
              className={`flex-shrink-0 rounded-full px-2.5 py-0.5 ${category === c ? "bg-gray-700 text-white" : "bg-white text-gray-500 ring-1 ring-gray-200"}`}
            >
              {c || "ทุกงาน"}
            </button>
          ))}
        </div>
      )}

      {tab === "overdue" && counts.overdue > 0 && (
        <p className="mb-3 rounded-xl bg-[#FBEFE3] px-3 py-2 text-sm text-[#9A5B23]">
          งานที่เลยเวลาแล้วแต่ยังไม่ได้ปิด — เปลี่ยนเป็น "เสร็จสิ้น" หรือ "ยกเลิก" ให้ตรงกับความจริง
        </p>
      )}

      {error && <p className="text-sm text-brand-red">{error}</p>}
      {appointments && groups.length === 0 && (
        <p className="py-6 text-center text-sm text-gray-400">
          {tab === "upcoming" ? "ไม่มีงานที่กำลังจะถึง" : tab === "overdue" ? "ไม่มีงานค้าง 👍" : "ยังไม่มีงานที่ปิดแล้ว"}
        </p>
      )}

      <div className="space-y-4">
        {groups.map((g) => (
          <div key={g.key}>
            <div className="mb-1.5 px-1 text-xs font-medium text-gray-500">{dayHeading(g.key)}</div>
            <div className="space-y-2">
              {g.items.map((a) => (
                <div
                  key={a.id}
                  className={`overflow-hidden rounded-xl border border-l-4 bg-white ${APPOINTMENT_TYPE_STYLES[a.type].bar}`}
                >
                  <Link to={`/appointments/${a.id}/edit`} className="flex items-center justify-between p-4 hover:bg-gray-50">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-gray-900">{a.customer_name}</span>
                        {a.customer_code && <span className="text-[11px] text-gray-400">{a.customer_code}</span>}
                        {tab === "overdue" ? (
                          <span className="rounded-full bg-[#FBEFE3] px-2 py-0.5 text-[11px] font-medium text-[#9A5B23]">เลยกำหนด</span>
                        ) : (
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${APPOINTMENT_STATUS_COLORS[a.status]}`}>
                            {APPOINTMENT_STATUS_LABELS[a.status]}
                          </span>
                        )}
                        {isAssignedTo(a, staff?.id) && (
                          <span className="rounded-full bg-brand-navy px-2 py-0.5 text-[11px] font-medium text-white">งานของคุณ</span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-gray-500">
                        <span className={`mr-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${APPOINTMENT_TYPE_STYLES[a.type].badge}`}>
                          {typeLabelWithCategory(a.type, a.category)}
                        </span>
                        {formatJobRange(a)}
                      </div>
                      <div className="mt-0.5 text-xs text-brand-navy">{jobPeople(a)}</div>
                      {surveyFeeBadge(a) && (
                        <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${surveyFeeBadge(a)!.className}`}>
                          {surveyFeeBadge(a)!.text}
                        </span>
                      )}
                      {photoBadge(a) && (can(staff, "photos.use") || isAssignedTo(a, staff?.id)) && (
                        <span className={`mr-1 mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${photoBadge(a)!.className}`}>{photoBadge(a)!.text}</span>
                      )}
                    </div>
                    <ChevronRightIcon className="h-5 w-5 flex-shrink-0 text-gray-300" />
                  </Link>
                  {/* ปิดงาน: งานเลยกำหนด หรืองานที่เริ่มแล้ว (ทำวันนี้) */}
                  {a.status === "scheduled" && new Date(a.scheduled_start).getTime() <= Date.now() && canCloseJob(a) && (
                    <div className="flex border-t border-gray-100 text-sm">
                      <button
                        onClick={() => closeJob(a, "completed")}
                        disabled={closingId === a.id}
                        className="flex-1 py-2 font-medium text-[#4C6B57] hover:bg-[#EDF4EF] disabled:opacity-50"
                      >
                        ✓ เสร็จสิ้น
                      </button>
                      {can(staff, "appointments.editAny") && (
                      <button
                        onClick={() => closeJob(a, "cancelled")}
                        disabled={closingId === a.id}
                        className="flex-1 border-l border-gray-100 py-2 text-gray-500 hover:bg-gray-50 disabled:opacity-50"
                      >
                        ยกเลิก
                      </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
