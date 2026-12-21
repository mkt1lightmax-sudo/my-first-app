import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { can, isOwner } from "../../lib/permissions";
import { api, ApiError } from "../../lib/api";
import { baht, QUOTE_STATUSES, QUOTE_STATUS_LABELS, QUOTE_STATUS_STYLES, thaiDate, type QuoteRow, type QuoteStatus } from "../../lib/quotes";
import { isStaleBuildError, showUpdateBanner, STALE_MSG } from "../../lib/staleBuild";
import { isIOS, makePdf, saveBlob, sharePdf, PAPER_CSS, paperHtml, printPaper, type PaperImages } from "../../lib/quotePaper";
import SignaturePad from "./SignaturePad";

// ดูใบเสนอราคา (หน้า A4 เหมือน PDF) + ดาวน์โหลด PDF / พิมพ์ / ลงนาม + สถานะ + เงินมัดจำ
const card = "rounded-2xl border border-gray-100 bg-white p-4 shadow-sm";
const btn = "rounded-lg border px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";

let imagesCache: PaperImages | null = null;

export default function QuoteViewPage() {
  const { id } = useParams();
  const { staff } = useAuth();
  const navigate = useNavigate();
  const [row, setRow] = useState<QuoteRow | null>(null);
  const [images, setImages] = useState<PaperImages | null>(imagesCache);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfReady, setPdfReady] = useState<Blob | null>(null);
  const [depAmount, setDepAmount] = useState("");
  const [depDate, setDepDate] = useState("");
  const [msg, setMsg] = useState("");
  const [mySig, setMySig] = useState<string | null | undefined>(undefined);
  const [padFor, setPadFor] = useState<null | { after?: "issuer" | "approver" }>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    api
      .get<{ quote: QuoteRow }>(`/quotes/${id}`)
      .then((r) => {
        setRow(r.quote);
        setDepAmount(r.quote.depositAmount == null ? "" : String(r.quote.depositAmount));
        setDepDate(r.quote.depositDate || "");
      })
      .catch((e) => setErr(e instanceof ApiError ? e.message : "โหลดไม่สำเร็จ"));
    if (!imagesCache)
      api
        .get<PaperImages>("/quotes/images")
        .then((r) => setImages((imagesCache = { logo: r.logo, stamp: r.stamp })))
        .catch(() => setImages({ logo: null, stamp: null }));
  }, [id]);

  // ย่อหน้า A4 (กว้าง 794px) ให้พอดีจอ
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const fit = () => setZoom(Math.min(1, el.clientWidth / 794));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [row, images]);

  const html = useMemo(() => (row?.data && images ? paperHtml(row.data, row.docNo, images) : ""), [row, images]);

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
  const draft = !row.docNo; // ร่างที่ข้อมูลยังไม่ครบ
  const fileName = `${row.docNo} ${q.customer.name}`.replace(/[\\/:*?"<>|]+/g, " ").trim() + ".pdf";
  const canIssuer = row.canEdit && !draft;
  const canApprover = isOwner(staff) && !draft;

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

  async function sign(role: "issuer" | "approver", action: "sign" | "clear") {
    setBusy(true);
    setMsg("");
    try {
      const r = await api.post<{ quote: QuoteRow }>(`/quotes/${id}/sign`, { role, action });
      setRow(r.quote);
      setMsg(action === "sign" ? "ลงนามแล้ว" : "ยกเลิกลงนามแล้ว");
    } catch (e) {
      if (e instanceof ApiError && e.status === 400 && /ลายเซ็น/.test(e.message)) setPadFor({ after: role });
      else setMsg(e instanceof ApiError ? e.message : "ลงนามไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function openPad() {
    if (mySig === undefined) {
      try {
        const r = await api.get<{ img: string | null }>("/quotes/me/signature");
        setMySig(r.img);
      } catch {
        setMySig(null);
      }
    }
    setPadFor({});
  }

  async function pdf() {
    setPdfBusy(true);
    setMsg("");
    setPdfReady(null);
    try {
      const blob = await makePdf(html, row!.docNo!);
      if (isIOS()) setPdfReady(blob);
      else saveBlob(blob, fileName);
    } catch (e) {
      if (isStaleBuildError(e)) {
        showUpdateBanner();
        setMsg(STALE_MSG);
        return;
      }
      const why = e instanceof Error && e.message ? ` (${e.message.slice(0, 120)})` : "";
      setMsg(`สร้าง PDF ไม่สำเร็จ${why} — ใช้ปุ่ม "พิมพ์" แล้วเลือกบันทึกเป็น PDF แทนได้`);
    } finally {
      setPdfBusy(false);
    }
  }

  async function remove() {
    if (!confirm(`ลบใบเสนอราคา ${row!.docNo ?? "ร่างนี้"}? ลบแล้วกู้คืนไม่ได้`)) return;
    try {
      await api.delete(`/quotes/${id}`);
      navigate(row!.surveyId ? `/surveys/${row!.surveyId}` : "/", { replace: true });
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "ลบไม่สำเร็จ");
    }
  }

  const sigBtn = (role: "issuer" | "approver", label: string) => {
    const signed = q.sig?.[role];
    return (
      <button key={role} disabled={busy} onClick={() => sign(role, signed ? "clear" : "sign")} className={btn}>
        {signed ? `ยกเลิกลงนาม${label}` : `ลงนาม${label}`}
      </button>
    );
  };

  return (
    <div className="space-y-4">
      <button onClick={() => navigate(-1)} className="text-sm text-brand-navy hover:underline">
        ← กลับ
      </button>

      <div className={card}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-xs text-gray-500">ใบเสนอราคา · {q.customer.name}</div>
            <h1 className="text-lg font-bold text-brand-navy">{row.docNo ?? "ร่าง · ยังไม่มีเลขที่ใบ"}</h1>
            <div className="text-xs text-gray-500">
              {thaiDate(q.issueDate)} · ยอด ฿{baht(row.total)}
            </div>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${QUOTE_STATUS_STYLES[row.status]}`}>{QUOTE_STATUS_LABELS[row.status]}</span>
        </div>
        {draft && (
          <div className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            ยังขาด: <b>{(row.missing ?? []).join(", ") || "ข้อมูลบางส่วน"}</b>
            <p className="mt-0.5 text-xs text-amber-800">กรอกให้ครบแล้วกดบันทึก — ระบบจะออกเลขที่ใบ แล้วดาวน์โหลด PDF / ลงนาม / เปลี่ยนสถานะได้</p>
            {row.canEdit && (
              <Link to={`/quotes/${row.id}/edit`} className="mt-2 inline-block rounded-lg bg-brand-navy px-4 py-2 text-sm font-semibold text-white">
                กรอกข้อมูลให้ครบ
              </Link>
            )}
          </div>
        )}
        {row.canEdit && !draft && (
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
          {draft ? null : pdfReady ? (
            <button
              onClick={async () => {
                const r = await sharePdf(pdfReady, fileName);
                if (r === "shared") setPdfReady(null);
              }}
              className="rounded-lg bg-brand-red px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
            >
              แชร์ / บันทึก PDF
            </button>
          ) : (
            <button onClick={pdf} disabled={pdfBusy || !html} className="rounded-lg bg-brand-navy px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60">
              {pdfBusy ? "กำลังสร้าง PDF..." : "ดาวน์โหลด PDF"}
            </button>
          )}
          {!draft && <button onClick={() => !printPaper(html, row.docNo!) && setMsg("เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — อนุญาตป๊อปอัปแล้วลองใหม่")} disabled={!html} className={btn}>
            พิมพ์
          </button>}
          {row.canEdit && !draft && (
            <Link to={`/quotes/${row.id}/edit`} className={btn}>
              แก้ไข
            </Link>
          )}
          {can(staff, "quotes.create") && (
            <Link to={`/quotes/new?copy=${row.id}`} className={btn}>
              คัดลอกเป็นใบใหม่
            </Link>
          )}
          {row.surveyId && (
            <Link to={`/surveys/${row.surveyId}`} className={btn}>
              ดูลูกค้า
            </Link>
          )}
          {isOwner(staff) && (
            <button onClick={remove} className="rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50">
              ลบ
            </button>
          )}
        </div>
        {(canIssuer || canApprover) && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
            {canIssuer && sigBtn("issuer", "ผู้ออกเอกสาร")}
            {canApprover && sigBtn("approver", "ผู้อนุมัติ")}
            <button onClick={openPad} className="text-sm text-brand-navy hover:underline">
              ✍️ ลายเซ็นของฉัน
            </button>
          </div>
        )}
        {msg && <p className="mt-2 text-xs text-gray-600">{msg}</p>}
      </div>

      {/* หน้า A4 */}
      <div ref={wrapRef} className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
        {html ? (
          <>
            <style>{PAPER_CSS}</style>
            <div className="qp" style={{ zoom }} dangerouslySetInnerHTML={{ __html: html }} />
          </>
        ) : (
          <p className="p-4 text-sm text-gray-400">กำลังโหลด...</p>
        )}
      </div>

      {/* เงินมัดจำ */}
      {!draft && (row.canEdit || row.depositAmount != null) && (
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

      <p className="text-center text-xs text-gray-400">
        สร้างโดย {row.createdByName || "-"}
        {row.updatedByName && row.updatedByName !== row.createdByName ? ` · แก้ล่าสุดโดย ${row.updatedByName}` : ""}
      </p>

      {padFor && (
        <SignaturePad
          current={mySig ?? null}
          onClose={() => setPadFor(null)}
          onSaved={(img) => {
            setMySig(img);
            const after = padFor.after;
            setPadFor(null);
            if (img && after) sign(after, "sign");
            else setMsg(img ? "บันทึกลายเซ็นแล้ว" : "ลบลายเซ็นแล้ว");
          }}
        />
      )}
    </div>
  );
}
