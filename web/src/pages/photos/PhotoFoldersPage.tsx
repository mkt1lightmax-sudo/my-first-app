import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, ApiError } from "../../lib/api";

type Row = { id: number; name: string; updated_at: string; photo_count: number };
type Customer = { id: number; customer_name: string | null; customer_phone: string | null; customer_address: string | null };

export default function PhotoFoldersPage() {
  const nav = useNavigate();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Customer[]>([]);
  const [busy, setBusy] = useState(false);
  const text = q.trim();

  useEffect(() => {
    api
      .get<{ items: Row[] }>("/photo-folders")
      .then((r) => setRows(r.items))
      .catch((e) => {
        setRows([]);
        setError(e instanceof ApiError ? e.message : "โหลดไม่สำเร็จ");
      });
  }, []);

  useEffect(() => {
    let stale = false;
    setFound([]);
    if (text.length < 2) return;
    const h = setTimeout(() => {
      api
        .get<{ surveys: Customer[] }>(`/surveys?q=${encodeURIComponent(text)}`)
        .then((r) => !stale && setFound(r.surveys.slice(0, 8)))
        .catch(() => {});
    }, 300);
    return () => {
      stale = true;
      clearTimeout(h);
    };
  }, [text]);

  async function open(body: { surveyId?: number; name?: string }) {
    setBusy(true);
    try {
      const r = await api.post<{ id: number }>("/photo-folders", body);
      nav(`/photos/${r.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "สร้างโฟลเดอร์ไม่สำเร็จ");
      setBusy(false);
    }
  }

  const shown = (rows || []).filter((r) => !text || r.name.toLowerCase().includes(text.toLowerCase()));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold text-gray-900">รูปหน้างาน</h1>
        <p className="text-xs text-gray-500">แยกโฟลเดอร์ตามลูกค้า รูปมีเวลาและพิกัด</p>
      </div>
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <input
        className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm focus:border-brand-navy focus:outline-none"
        placeholder="พิมพ์ชื่อหรือเบอร์ลูกค้า เพื่อค้นหาหรือสร้างโฟลเดอร์"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {text.length >= 2 && (
        <section className="overflow-hidden rounded-xl border bg-white text-sm">
          <div className="bg-gray-50 px-3 py-1.5 text-xs text-gray-500">เปิดโฟลเดอร์ให้</div>
          {found.map((c) => (
            <button key={c.id} type="button" disabled={busy} onClick={() => open({ surveyId: c.id })} className="block w-full border-t px-3 py-2 text-left hover:bg-gray-50">
              <div className="font-medium text-gray-900">{c.customer_name || "-"}</div>
              <div className="truncate text-xs text-gray-500">
                {c.customer_phone || ""} {c.customer_address || ""}
              </div>
            </button>
          ))}
          <button type="button" disabled={busy} onClick={() => open({ name: text })} className="block w-full border-t px-3 py-2.5 text-left font-medium text-brand-navy hover:bg-gray-50">
            + สร้างโฟลเดอร์ใหม่ชื่อ “{text}”
          </button>
        </section>
      )}
      {rows === null ? (
        <p className="text-sm text-gray-500">กำลังโหลด…</p>
      ) : shown.length === 0 ? (
        !text && <p className="text-sm text-gray-500">ยังไม่มีโฟลเดอร์ พิมพ์ชื่อลูกค้าด้านบนเพื่อเริ่ม</p>
      ) : (
        <section className="divide-y overflow-hidden rounded-xl border bg-white">
          {shown.map((r) => (
            <Link key={r.id} to={`/photos/${r.id}`} className="flex items-center gap-3 p-3 hover:bg-gray-50">
              <span className="text-2xl leading-none">📁</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-gray-900">{r.name}</div>
                <div className="text-xs text-gray-500">
                  {r.photo_count} รูป · {new Date(r.updated_at).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "2-digit" })}
                </div>
              </div>
              <span className="text-gray-400">›</span>
            </Link>
          ))}
        </section>
      )}
    </div>
  );
}
