import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { can, isOwner } from "../../lib/permissions";
import { api, ApiError } from "../../lib/api";
import {
  addDays,
  baht,
  lineAmount,
  QUOTE_STATUSES,
  QUOTE_STATUS_LABELS,
  QUOTE_STATUS_STYLES,
  thaiDate,
  type Line,
  type QuoteRow,
  type QuoteStatus,
} from "../../lib/quotes";

// ดูใบเสนอราคา + เปลี่ยนสถานะ + บันทึกเงินมัดจำ (PDF/ลายเซ็น = รอบถัดไป)
const card = "rounded-2xl border border-gray-100 bg-white p-4 shadow-sm";

export default function QuoteViewPage() {
  const { id } = useParams();
  const { staff } = useAuth();
  const navigate = useNavigate();
  const [row, setRow] = useState<QuoteRow | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [depAmount, setDepAmount] = useState("");
  const [depDate, setDepDate] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    api
      .get<{ quote: QuoteRow }>(`/quotes/${id}`)
      .then((r) => {
        setRow(r.quote);
        setDepAmount(r.quote.depositAmount == null ? "" : String(r.quote.depositAmount));
        setDepDate(r.quote.depositDate || "");
      })
      .catch((e) => setErr(e instanceof ApiError ? e.message : "โหลดไม่สำเร็จ"));
  }, [id]);

  if (err)
    return (
      <div className="space-y-3">
        <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{err}</p>
        <button onClick={() => navigate(-1)} className="text-sm text-brand-navy hover:underline">
          ← กลับ
        </button>
      </div>
    );
  if (!row || !row.data) return <p className="text-sm text-gray-400">กำลังโหลด...</p>;
  const q = row.data;
  const t = q.totals!;

  async function setStatus(status: QuoteStatus, extra: Record<string, unknown> = {}) {
    setBusy(true);
    setMsg("");
    try {
      const r = await api.put<{ quote: QuoteRow }>(`/quotes/${id}/status`, { status, ...extra });
      setRow(r.quote);
      setMsg("บันทึกแล้ว");
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm(`ลบใบเสนอราคา ${row!.docNo}? ลบแล้วกู้คืนไม่ได้`)) return;
    try {
      await api.delete(`/quotes/${id}`);
      navigate(row!.surveyId ? `/surveys/${row!.surveyId}` : "/", { replace: true });
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "ลบไม่สำเร็จ");
    }
  }

  return (
    <div className="space-y-4">
      <button onClick={() => navigate(-1)} className="text-sm text-brand-navy hover:underline">
        ← กลับ
      </button>

      <div className={card}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-xs text-gray-500">ใบเสนอราคา</div>
            <h1 className="text-lg font-bold text-brand-navy">{row.docNo}</h1>
            <div className="text-xs text-gray-500">
              {thaiDate(q.issueDate)} · ยืนราคาถึง {thaiDate(q.validUntil || addDays(q.issueDate, q.validDays))} · สาขา {q.branch.name}
            </div>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${QUOTE_STATUS_STYLES[row.status]}`}>{QUOTE_STATUS_LABELS[row.status]}</span>
        </div>
        {row.canEdit && (
          <div className="mt-3 flex flex-wrap gap-2">
            {QUOTE_STATUSES.map((s) => (
              <button
                key={s}
                disabled={busy || s === row.status}
                onClick={() => setStatus(s)}
                className={`rounded-full border px-3 py-1 text-xs font-medium ${
                  s === row.status ? "border-brand-navy bg-brand-navy text-white" : "border-gray-200 text-gray-600 hover:border-brand-navy/40"
                }`}
              >
                {QUOTE_STATUS_LABELS[s]}
              </button>
            ))}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {row.canEdit && (
            <Link to={`/quotes/${row.id}/edit`} className="rounded-lg border px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
              แก้ไข
            </Link>
          )}
          {can(staff, "quotes.create") && (
            <Link to={`/quotes/new?copy=${row.id}`} className="rounded-lg border px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
              คัดลอกเป็นใบใหม่
            </Link>
          )}
          {row.surveyId && (
            <Link to={`/surveys/${row.surveyId}`} className="rounded-lg border px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
              ดูลูกค้า
            </Link>
          )}
          {isOwner(staff) && (
            <button onClick={remove} className="rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50">
              ลบ
            </button>
          )}
        </div>
        {msg && <p className="mt-2 text-xs text-gray-600">{msg}</p>}
        <p className="mt-2 text-xs text-gray-400">PDF และลายเซ็น — กำลังทำในรอบถัดไป</p>
      </div>

      <div className={card}>
        <h2 className="mb-2 font-semibold text-gray-800">ลูกค้า</h2>
        <div className="space-y-0.5 text-sm text-gray-700">
          <div className="font-medium">{q.customer.name}</div>
          <div>{q.customer.phone}</div>
          {q.customer.address && <div className="whitespace-pre-line text-gray-600">{q.customer.address}</div>}
          {q.customer.email && <div>{q.customer.email}</div>}
          {q.customer.taxId && <div>เลขผู้เสียภาษี {q.customer.taxId}</div>}
          {q.customer.project && <div>โครงการ: {q.customer.project}</div>}
          {q.customer.sales && <div className="text-gray-500">ผู้เสนอราคา: {q.customer.sales}</div>}
        </div>
      </div>

      <div className={card}>
        <h2 className="mb-2 font-semibold text-gray-800">รายการ</h2>
        <Lines lines={q.main} />
        {q.opts.length > 0 && (
          <>
            <div className="mb-1 mt-3 text-xs font-semibold text-gray-500">อุปกรณ์เสริม</div>
            <Lines lines={q.opts} />
          </>
        )}
        <div className="mt-3 space-y-1 border-t pt-3 text-sm">
          {q.billDisc > 0 && <Row label="ส่วนลด" value={`-${baht(q.billDisc)}`} />}
          <Row label={q.priceMode === "inc" ? "ราคาก่อน VAT" : "รวมเป็นเงิน"} value={baht(t.base)} />
          <Row label={`VAT ${q.vat}%`} value={baht(t.vat)} />
          <div className="flex justify-between pt-1 text-base font-bold text-brand-navy">
            <span>ยอดชำระสุทธิ</span>
            <span>฿{baht(t.total)}</span>
          </div>
          <div className="text-right text-xs text-gray-500">({t.words})</div>
        </div>
      </div>

      <div className={card}>
        <h2 className="mb-2 font-semibold text-gray-800">การชำระเงิน</h2>
        {q.payMode === "cash" ? (
          <div className="space-y-1 text-sm">
            {t.installments.map((it) => (
              <Row key={it.label} label={it.label} value={baht(it.amount)} />
            ))}
          </div>
        ) : (
          <p className="text-sm text-gray-700">{q.loanText || "สินเชื่อธนาคาร"}</p>
        )}
      </div>

      {/* เงินมัดจำ */}
      {(row.canEdit || row.depositAmount != null) && (
        <div className={card}>
          <h2 className="mb-2 font-semibold text-gray-800">เงินมัดจำ</h2>
          {row.canEdit ? (
            <div className="flex flex-wrap items-end gap-2 text-sm">
              <label className="block">
                <span className="mb-1 block text-xs text-gray-500">ยอด (บาท)</span>
                <input type="number" min={0} className="w-32 rounded-xl border border-gray-200 px-3 py-2" value={depAmount} placeholder="5000" onChange={(e) => setDepAmount(e.target.value)} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs text-gray-500">วันที่รับ</span>
                <input type="date" className="rounded-xl border border-gray-200 px-3 py-2" value={depDate} onChange={(e) => setDepDate(e.target.value)} />
              </label>
              <button
                disabled={busy}
                onClick={() =>
                  setStatus(depAmount && row.status !== "won" ? "deposit" : row.status, {
                    depositAmount: depAmount === "" ? null : Number(depAmount),
                    depositDate: depDate || null,
                  })
                }
                className="rounded-xl bg-brand-navy px-4 py-2 font-semibold text-white disabled:opacity-60"
              >
                บันทึกมัดจำ
              </button>
            </div>
          ) : (
            <p className="text-sm text-gray-700">
              ฿{baht(row.depositAmount!)} {row.depositDate ? `· ${thaiDate(row.depositDate)}` : ""}
            </p>
          )}
          <p className="mt-2 text-xs text-gray-400">รูปสลิป — จะเพิ่มทีหลัง</p>
        </div>
      )}

      {q.notes.length > 0 && (
        <div className={card}>
          <h2 className="mb-2 font-semibold text-gray-800">หมายเหตุ</h2>
          <ol className="space-y-1 text-xs text-gray-600">
            {q.notes.map((n, i) => (
              <li key={i} className={/^\s/.test(n) ? "pl-4" : ""}>
                {n.trim()}
              </li>
            ))}
          </ol>
        </div>
      )}

      <p className="text-center text-xs text-gray-400">
        สร้างโดย {row.createdByName || "-"}
        {row.updatedByName && row.updatedByName !== row.createdByName ? ` · แก้ล่าสุดโดย ${row.updatedByName}` : ""}
      </p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-gray-600">
      <span>{label}</span>
      <span className="font-medium text-gray-800">{value}</span>
    </div>
  );
}

function Lines({ lines }: { lines: Line[] }) {
  return (
    <div className="space-y-2">
      {lines.map((l, i) => {
        const [title, ...rest] = l.desc.split("\n");
        return (
          <div key={i} className={`rounded-xl bg-gray-50 p-3 text-sm ${l.inc === 0 ? "opacity-70" : ""}`}>
            <div className="flex justify-between gap-3">
              <span className="font-medium text-gray-800">
                {title}
                {l.inc === 0 && <span className="ml-1 text-xs text-gray-500">(ตัวเลือก ไม่รวมยอด)</span>}
              </span>
              <span className="shrink-0 font-semibold text-brand-navy">{baht(lineAmount(l))}</span>
            </div>
            <div className="text-xs text-gray-500">
              {l.qty} {l.unit} × {baht(l.price)}
              {l.disc > 0 ? ` − ส่วนลด ${baht(l.disc)}` : ""}
            </div>
            {rest.length > 0 && <p className="mt-1 whitespace-pre-line text-xs text-gray-500">{rest.join("\n")}</p>}
          </div>
        );
      })}
    </div>
  );
}
