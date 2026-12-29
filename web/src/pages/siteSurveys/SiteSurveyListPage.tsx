import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { isOwner } from "../../lib/permissions";
import type { Engineer, SiteSettings } from "../../lib/siteSurvey";

type Row = { id: number; status: string; customer_name: string | null; survey_date: string | null; updated_at: string; photo_count: number };
type Customer = { id: number; customer_name: string | null; customer_phone: string | null; customer_address: string | null };

const input = "w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand-navy focus:outline-none";

export default function SiteSurveyListPage() {
  const nav = useNavigate();
  const { staff } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Customer[]>([]);
  const [busy, setBusy] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    api
      .get<{ items: Row[] }>("/site-surveys")
      .then((r) => setRows(r.items))
      .catch((e) => setError(e instanceof ApiError ? e.message : "โหลดไม่สำเร็จ"));
  }, []);

  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) return setFound([]);
    const h = setTimeout(() => {
      api
        .get<{ surveys: Customer[] }>(`/surveys?q=${encodeURIComponent(t)}`)
        .then((r) => setFound(r.surveys.slice(0, 8)))
        .catch(() => setFound([]));
    }, 300);
    return () => clearTimeout(h);
  }, [q]);

  async function create(body: { surveyId?: number; customerName?: string }) {
    setBusy(true);
    try {
      const r = await api.post<{ id: number }>("/site-surveys", body);
      nav(`/site-surveys/${r.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "สร้างงานไม่สำเร็จ");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-gray-900">สำรวจหน้างาน</h1>
          <p className="text-xs text-gray-500">รายงานการสำรวจ ภาคผนวก ข (โครงการโซลาร์ภาคประชาชน)</p>
        </div>
        {isOwner(staff) && (
          <button type="button" onClick={() => setShowSettings((s) => !s)} className="rounded-lg border px-3 py-1.5 text-xs text-gray-700">
            ⚙ ตั้งค่า
          </button>
        )}
      </div>
      {showSettings && <SettingsCard />}
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <section className="rounded-2xl border bg-white p-4">
        <div className="mb-2 text-sm font-semibold text-gray-800">+ งานสำรวจใหม่</div>
        <input className={input} placeholder="ค้นหาลูกค้า (ชื่อ / เบอร์)" value={q} onChange={(e) => setQ(e.target.value)} />
        {found.length > 0 && (
          <div className="mt-2 divide-y rounded-lg border">
            {found.map((c) => (
              <button key={c.id} type="button" disabled={busy} onClick={() => create({ surveyId: c.id })} className="block w-full px-3 py-2 text-left text-sm hover:bg-gray-50">
                <div className="font-medium text-gray-900">{c.customer_name || "-"}</div>
                <div className="truncate text-xs text-gray-500">
                  {c.customer_phone || ""} {c.customer_address || ""}
                </div>
              </button>
            ))}
          </div>
        )}
        {q.trim().length >= 2 && (
          <button type="button" disabled={busy} onClick={() => create({ customerName: q.trim() })} className="mt-2 text-xs text-brand-navy underline">
            ไม่มีในระบบ — สร้างงานชื่อ “{q.trim()}”
          </button>
        )}
      </section>

      <section className="space-y-2">
        {rows === null ? (
          <p className="text-sm text-gray-500">กำลังโหลด…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-gray-500">ยังไม่มีงานสำรวจ</p>
        ) : (
          rows.map((r) => (
            <Link key={r.id} to={`/site-surveys/${r.id}`} className="flex items-center gap-3 rounded-xl border bg-white p-3 hover:bg-gray-50">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-gray-900">{r.customer_name || "-"}</div>
                <div className="text-xs text-gray-500">
                  SV-{String(r.id).padStart(4, "0")} · {r.survey_date || ""} · รูป {r.photo_count}
                </div>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-xs ${r.status === "done" ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-600"}`}>
                {r.status === "done" ? "เสร็จแล้ว" : "ร่าง"}
              </span>
            </Link>
          ))
        )}
      </section>
    </div>
  );
}

function SettingsCard() {
  const [s, setS] = useState<SiteSettings | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    api.get<{ settings: SiteSettings }>("/site-surveys/settings").then((r) => setS(r.settings));
  }, []);
  if (!s) return <p className="text-sm text-gray-500">กำลังโหลด…</p>;
  const setEng = (i: number, patch: Partial<Engineer>) => setS({ ...s, engineers: s.engineers.map((e, k) => (k === i ? { ...e, ...patch } : e)) });
  return (
    <section className="space-y-3 rounded-2xl border bg-white p-4 text-sm">
      <div className="grid grid-cols-2 gap-2">
        <label>
          <span className="text-xs text-gray-500">การไฟฟ้า</span>
          <select className={input} value={s.utility} onChange={(e) => setS({ ...s, utility: e.target.value as "pea" | "mea" })}>
            <option value="pea">กฟภ.</option>
            <option value="mea">กฟน.</option>
          </select>
        </label>
        <label>
          <span className="text-xs text-gray-500">เลขที่ Vendor List</span>
          <input className={input} value={s.vendorNo} onChange={(e) => setS({ ...s, vendorNo: e.target.value })} />
        </label>
      </div>
      {(
        [
          ["name", "บริษัท/ชื่อ (บนฟอร์ม)"],
          ["phone", "โทรศัพท์"],
          ["address", "ที่อยู่"],
        ] as const
      ).map(([k, label]) => (
        <label key={k} className="block">
          <span className="text-xs text-gray-500">{label}</span>
          <input className={input} placeholder="ว่างไว้ = ใช้ข้อมูลเดียวกับใบเสนอราคา" value={s.company?.[k] || ""} onChange={(e) => setS({ ...s, company: { ...s.company, [k]: e.target.value } })} />
        </label>
      ))}
      <div>
        <div className="mb-1 text-xs text-gray-500">วิศวกรผู้ตรวจสอบ</div>
        {s.engineers.map((e, i) => (
          <div key={e.id} className="mb-2 flex gap-2">
            <input className={input} placeholder="ชื่อ-นามสกุล" value={e.name} onChange={(ev) => setEng(i, { name: ev.target.value })} />
            <input className={input} placeholder="เลขทะเบียน กว." value={e.license} onChange={(ev) => setEng(i, { license: ev.target.value })} />
            <button type="button" onClick={() => setS({ ...s, engineers: s.engineers.filter((_, k) => k !== i) })} className="px-2 text-red-600">
              ✕
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setS({ ...s, engineers: [...s.engineers, { id: Math.random().toString(36).slice(2, 10), name: "", license: "" }] })}
          className="text-xs text-brand-navy underline"
        >
          + เพิ่มวิศวกร
        </button>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={async () => {
            const r = await api.put<{ settings: SiteSettings }>("/site-surveys/settings", { settings: s });
            setS(r.settings);
            setMsg("บันทึกแล้ว");
          }}
          className="rounded-lg bg-brand-navy px-4 py-2 font-medium text-white"
        >
          บันทึกการตั้งค่า
        </button>
        {msg && <span className="text-xs text-green-700">{msg}</span>}
      </div>
    </section>
  );
}
