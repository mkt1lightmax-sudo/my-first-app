import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { can, isOwner } from "../../lib/permissions";
import { api } from "../../lib/api";
import { SearchIcon } from "../../components/icons";
import { baht, QUOTE_STATUSES, QUOTE_STATUS_LABELS, QUOTE_STATUS_STYLES, thaiDate, type QuoteRow, type QuoteStatus } from "../../lib/quotes";

// รายการใบเสนอราคา — สถิติ ค้นหา กรองสถานะ ส่งออก CSV (เห็นตามสิทธิ์: เซลเห็นของตัวเอง ฯลฯ)
const short = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString("th-TH", { maximumFractionDigits: 2 })}M` : (n || 0).toLocaleString("th-TH", { maximumFractionDigits: 0 });

export default function QuoteListPage() {
  const { staff } = useAuth();
  const [rows, setRows] = useState<QuoteRow[] | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<QuoteStatus | "all" | "incomplete">("all");
  const canCreate = can(staff, "quotes.create");

  useEffect(() => {
    api
      .get<{ quotes: QuoteRow[] }>("/quotes")
      .then((r) => setRows(r.quotes))
      .catch(() => setRows([]));
  }, []);

  const list = useMemo(() => {
    if (!rows) return [];
    const s = search.trim().toLowerCase();
    const digits = s.replace(/\D/g, "");
    return rows.filter(
      (r) =>
        (status === "all" || (status === "incomplete" ? !r.docNo : r.status === status)) &&
        (!s ||
          (r.docNo ?? "").toLowerCase().includes(s) ||
          r.customerName.toLowerCase().includes(s) ||
          (r.project || "").toLowerCase().includes(s) ||
          (r.regNo || "").toLowerCase().includes(s) ||
          (digits.length >= 4 && (r.phone || "").replace(/\D/g, "").includes(digits)))
    );
  }, [rows, search, status]);

  const stats = useMemo(() => {
    const all = rows || [];
    return {
      count: all.length,
      offered: all.filter((r) => r.status !== "lost").reduce((s, r) => s + r.total, 0),
      won: all.filter((r) => r.status === "won").reduce((s, r) => s + r.total, 0),
    };
  }, [rows]);

  // CSV (UTF-8 มี BOM ให้ Excel อ่านภาษาไทยได้) — ส่งออกตามที่กรองอยู่
  function exportCsv() {
    const head = ["เลขที่", "วันที่ออก", "สาขา", "ลูกค้า", "เบอร์โทร", "โครงการ", "พนักงานขาย", "ยอดสุทธิ", "สถานะ", "มัดจำ", "วันที่มัดจำ", "สร้างโดย"];
    const cell = (v: unknown) => {
      const t = String(v ?? "");
      return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const lines = list.map((r) =>
      [r.docNo ?? "ร่าง (ข้อมูลไม่ครบ)", r.issueDate, r.branchCode, r.customerName, r.phone, r.project, r.sales, r.total.toFixed(2), QUOTE_STATUS_LABELS[r.status], r.depositAmount ?? "", r.depositDate ?? "", r.createdByName ?? ""]
        .map(cell)
        .join(",")
    );
    const blob = new Blob(["﻿" + [head.join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `ใบเสนอราคา-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold text-brand-navy">ใบเสนอราคา</h1>
        <div className="flex gap-2">
          {isOwner(staff) && (
            <Link to="/quotes/settings" className="rounded-lg border bg-white px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50">
              ตั้งค่า
            </Link>
          )}
          <button onClick={exportCsv} disabled={!list.length} className="rounded-lg border bg-white px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50">
            ⬇ CSV
          </button>
          {canCreate && (
            <Link to="/quotes/new" className="rounded-lg bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">
              + สร้าง
            </Link>
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl bg-white p-2.5 shadow-sm">
          <div className="text-[11px] text-gray-500">จำนวนใบ</div>
          <div className="text-base font-semibold text-brand-navy">{rows ? stats.count : "–"}</div>
        </div>
        <div className="rounded-xl bg-white p-2.5 shadow-sm">
          <div className="text-[11px] text-gray-500">มูลค่าที่เสนอ</div>
          <div className="text-base font-semibold text-brand-navy">{rows ? `฿${short(stats.offered)}` : "–"}</div>
        </div>
        <div className="rounded-xl bg-white p-2.5 shadow-sm">
          <div className="text-[11px] text-gray-500">ลูกค้าตกลง</div>
          <div className="text-base font-semibold text-green-700">{rows ? `฿${short(stats.won)}` : "–"}</div>
        </div>
      </div>

      <label className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2">
        <SearchIcon className="h-4 w-4 text-gray-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ค้นหาเลขที่ / ลูกค้า / โครงการ / เบอร์"
          className="w-full bg-transparent text-sm focus:outline-none"
        />
      </label>

      <div className="flex flex-wrap gap-1.5">
        {(["all", ...QUOTE_STATUSES] as const).map((s) => (
          <button
            key={s}
            onClick={() => setStatus(s)}
            className={`rounded-full border px-3 py-1 text-xs ${status === s ? "border-brand-navy bg-brand-navy text-white" : "border-gray-200 bg-white text-gray-600"}`}
          >
            {s === "all" ? "ทั้งหมด" : QUOTE_STATUS_LABELS[s]}
            {rows && s !== "all" ? ` ${rows.filter((r) => r.status === s).length}` : ""}
          </button>
        ))}
        {rows?.some((r) => !r.docNo) && (
          <button
            onClick={() => setStatus("incomplete")}
            className={`rounded-full border px-3 py-1 text-xs ${status === "incomplete" ? "border-gray-700 bg-gray-700 text-white" : "border-gray-300 bg-gray-100 text-gray-700"}`}
          >
            ร่าง · ข้อมูลไม่ครบ {rows.filter((r) => !r.docNo).length}
          </button>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl bg-white shadow-sm">
        {rows === null ? (
          <p className="p-4 text-sm text-gray-400">กำลังโหลด...</p>
        ) : rows.length === 0 && canCreate ? (
          <div className="px-4 py-10 text-center">
            <p className="font-medium text-gray-800">ยังไม่มีใบเสนอราคา</p>
            <p className="mt-1 text-sm text-gray-500">กรอกข้อมูลลูกค้า เลือกแพ็กเกจ ระบบคิดราคาและเพิ่มลูกค้าให้อัตโนมัติ</p>
            <Link to="/quotes/new" className="mt-4 inline-block rounded-xl bg-brand-navy px-5 py-2.5 text-sm font-semibold text-white hover:opacity-90">
              + สร้างใบเสนอราคา
            </Link>
          </div>
        ) : list.length === 0 ? (
          <p className="p-4 text-sm text-gray-400">
            {rows.length ? "ไม่พบใบที่ตรงกับที่ค้นหา" : "ยังไม่มีใบเสนอราคาที่คุณดูได้"}
          </p>
        ) : (
          <div className="divide-y divide-gray-100">
            {list.map((r) => (
              <Link key={r.id} to={`/quotes/${r.id}`} className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-gray-50">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-gray-900">{r.customerName}</div>
                  <div className="truncate text-[11px] text-gray-500">
                    {r.docNo ?? <span className="font-medium text-gray-700">ร่าง · ยังไม่มี{(r.missing ?? []).join(", ")}</span>} · {thaiDate(r.issueDate)}
                    {r.createdByName ? ` · ${r.createdByName}` : ""}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="text-sm font-semibold text-gray-800">฿{baht(r.total)}</div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${QUOTE_STATUS_STYLES[r.status]}`}>{QUOTE_STATUS_LABELS[r.status]}</span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
      {rows && rows.length >= 500 && <p className="text-center text-xs text-gray-400">แสดง 500 ใบล่าสุด</p>}
    </div>
  );
}
