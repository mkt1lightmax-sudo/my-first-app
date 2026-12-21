import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { can } from "../../lib/permissions";
import { api } from "../../lib/api";
import { baht, QUOTE_STATUS_LABELS, QUOTE_STATUS_STYLES, thaiDate, type QuoteRow } from "../../lib/quotes";

// ใบเสนอราคาของลูกค้าคนนี้ (หน้าลูกค้า) + ปุ่มสร้างใบใหม่
export default function CustomerQuotesCard({ surveyId }: { surveyId: number | string }) {
  const { staff } = useAuth();
  const [rows, setRows] = useState<QuoteRow[] | null>(null);
  const canView = can(staff, "quotes.view");
  const canCreate = can(staff, "quotes.create");

  useEffect(() => {
    if (!canView) return;
    api
      .get<{ quotes: QuoteRow[] }>(`/quotes?survey_id=${surveyId}`)
      .then((r) => setRows(r.quotes))
      .catch(() => setRows([]));
  }, [surveyId, canView]);

  if (!canView) return null;
  if (!canCreate && rows && rows.length === 0) return null;

  return (
    <div className="rounded-lg border bg-white p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-sm font-medium text-gray-900">ใบเสนอราคา</div>
        {canCreate && (
          <Link to={`/quotes/new?survey=${surveyId}`} className="rounded-lg bg-brand-navy px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">
            + สร้างใบเสนอราคา
          </Link>
        )}
      </div>
      {rows === null ? (
        <p className="text-xs text-gray-400">กำลังโหลด...</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-gray-400">ยังไม่มีใบเสนอราคา</p>
      ) : (
        <div className="divide-y">
          {rows.map((r) => (
            <Link key={r.id} to={`/quotes/${r.id}`} className="flex items-center justify-between gap-2 py-2 text-sm hover:bg-gray-50">
              <div className="min-w-0">
                <div className="truncate font-medium text-brand-navy">{r.docNo ?? `ร่าง · ยังไม่มี${(r.missing ?? []).join(", ")}`}</div>
                <div className="text-xs text-gray-500">
                  {thaiDate(r.issueDate)} · {r.createdByName || "-"}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="font-semibold text-gray-800">฿{baht(r.total)}</div>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${QUOTE_STATUS_STYLES[r.status]}`}>{QUOTE_STATUS_LABELS[r.status]}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
