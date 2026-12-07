import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { CUSTOMER_STATUS_LABELS, type CustomerStatus } from "../../lib/survey";
import { SearchIcon } from "../../components/icons";

// เลือกลูกค้าก่อนสร้างใบเสนอราคา — ลูกค้าของฉันขึ้นก่อน, บอกว่ามีใบอยู่แล้วกี่ใบ (กันออกซ้ำ)
type Customer = { id: number; customer_name: string; customer_phone: string | null; status: CustomerStatus; mine: boolean; quotes: number };

export default function CustomerPicker({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [term, setTerm] = useState("");
  const [rows, setRows] = useState<Customer[] | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      api
        .get<{ customers: Customer[] }>(`/quotes/customers?q=${encodeURIComponent(term.trim())}`)
        .then((r) => setRows(r.customers))
        .catch(() => setRows([]));
    }, 250);
    return () => clearTimeout(t);
  }, [term]);

  const mine = rows?.filter((c) => c.mine) ?? [];
  const others = rows?.filter((c) => !c.mine) ?? [];

  const item = (c: Customer) => (
    <button
      key={c.id}
      onClick={() => navigate(`/quotes/new?survey=${c.id}`)}
      className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-gray-50"
    >
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-gray-900">{c.customer_name || "(ไม่มีชื่อ)"}</span>
        <span className="block truncate text-[11px] text-gray-500">
          {c.customer_phone || "-"} · {CUSTOMER_STATUS_LABELS[c.status] ?? c.status}
        </span>
      </span>
      {c.quotes > 0 && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">มี {c.quotes} ใบ</span>}
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose}>
      <div className="flex max-h-[85vh] w-full max-w-md flex-col rounded-t-2xl bg-white sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 pb-2 pt-4">
          <h3 className="font-semibold text-brand-navy">เลือกลูกค้า</h3>
          <button onClick={onClose} className="text-sm text-gray-500" aria-label="ปิด">
            ✕
          </button>
        </div>
        <label className="mx-4 flex items-center gap-2 rounded-xl border border-gray-200 px-3 py-2">
          <SearchIcon className="h-4 w-4 text-gray-400" />
          <input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="ค้นหาชื่อ / เบอร์โทร / รหัสลูกค้า" className="w-full bg-transparent text-sm focus:outline-none" />
        </label>
        <div className="mt-2 flex-1 overflow-y-auto">
          {rows === null ? (
            <p className="px-4 py-3 text-sm text-gray-400">กำลังโหลด...</p>
          ) : rows.length === 0 ? (
            <p className="px-4 py-3 text-sm text-gray-400">ไม่พบลูกค้า{term ? ` "${term}"` : ""}</p>
          ) : (
            <>
              {mine.length > 0 && <div className="px-4 pb-1 pt-2 text-[11px] font-semibold text-gray-500">ลูกค้าของฉัน</div>}
              <div className="divide-y divide-gray-100">{mine.map(item)}</div>
              {others.length > 0 && <div className="px-4 pb-1 pt-3 text-[11px] font-semibold text-gray-500">{mine.length ? "ลูกค้าอื่น" : "ลูกค้าล่าสุด"}</div>}
              <div className="divide-y divide-gray-100">{others.map(item)}</div>
            </>
          )}
        </div>
        <div className="border-t px-4 py-3">
          <Link to="/surveys/new" className="text-sm font-medium text-brand-navy hover:underline">
            + เพิ่มลูกค้าใหม่ (ยังไม่มีในระบบ)
          </Link>
          <p className="mt-1 text-[11px] text-gray-400">ลูกค้าที่มีใบแล้ว ถ้าแค่ปรับราคา ให้เปิดใบเดิมแล้วกด "แก้ไข" แทนการออกใบใหม่</p>
        </div>
      </div>
    </div>
  );
}
