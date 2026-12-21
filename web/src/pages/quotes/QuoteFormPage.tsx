import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { can } from "../../lib/permissions";
import { api, ApiError } from "../../lib/api";
import { parsePhones } from "../../lib/phones";
import {
  addDays,
  baht,
  bahtShort,
  bangkokToday,
  catalogFits,
  computeTotals,
  formatTaxId,
  formatThaiPhone,
  lineAmount,
  notesFor,
  packageLine,
  type Line,
  type Pkg,
  type QuoteData,
  type QuoteRow,
  type QuoteSettings,
} from "../../lib/quotes";

// สร้าง/แก้ใบเสนอราคา
// /quotes/new?survey=ID (จากหน้าลูกค้า), /quotes/new?copy=ID (คัดลอกใบเดิม), /quotes/:id/edit
// เซล: เลือกแพ็กเกจ + อุปกรณ์เสริม ราคามาจากการตั้งค่า ใส่ส่วนลดไม่ได้
// เจ้าของ/แอดมิน/ผู้ช่วย: แก้ราคา ส่วนลด VAT วันที่ สาขา หมายเหตุ และเพิ่มรายการเองได้

const input =
  "w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm focus:border-brand-navy focus:outline-none focus:ring-2 focus:ring-brand-navy/20 disabled:bg-gray-50 disabled:text-gray-500";
const chip = (on: boolean) =>
  `rounded-full border px-3 py-1.5 text-sm font-medium transition ${
    on ? "border-brand-navy bg-brand-navy text-white" : "border-gray-200 bg-white text-gray-700 hover:border-brand-navy/40"
  }`;
const card = "rounded-2xl border border-gray-100 bg-white p-4 shadow-sm";

type Match = { id: number; customer_code: string | null; customer_name: string | null; customer_phone: string | null; customer_address: string | null; pp_ref?: string | null };
type Survey = { id: number; customer_name: string | null; customer_phone: string | null; customer_address: string | null; sales_name: string | null; pp_ref?: string | null };

function emptyQuote(s: QuoteSettings, branchCode: string | null): QuoteData {
  const br = s.branches.find((b) => b.code === branchCode) || s.branches[0];
  return {
    issueDate: bangkokToday(),
    validDays: s.defaults.validDays,
    ref: "",
    workType: "On-Grid",
    branch: { code: br.code, name: br.name },
    customer: { name: "", phone: "", address: "", email: "", taxId: "", regNo: "", project: "", sales: "" },
    main: [],
    opts: [],
    priceMode: "ex",
    payMode: "cash",
    loanText: "ชำระผ่านสินเชื่อธนาคาร",
    billDisc: 0,
    vat: s.defaults.vat,
    notes: s.notes,
    surveyDep: 5000, // มัดจำค่าสำรวจ (ตรงกับ SURVEY_DEPOSIT ฝั่ง server)
  };
}

export default function QuoteFormPage() {
  const { staff } = useAuth();
  const { id } = useParams();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const surveyParam = sp.get("survey");
  const copyParam = sp.get("copy");

  const [settings, setSettings] = useState<QuoteSettings | null>(null);
  const [full, setFull] = useState(false);
  const [salesNames, setSalesNames] = useState<string[]>([]);
  useEffect(() => {
    api
      .get<{ staff: { name: string; role: string }[] }>("/staff")
      .then((r) => setSalesNames(r.staff.filter((x) => ["sales", "admin", "assistant"].includes(x.role)).map((x) => x.name)))
      .catch(() => {});
  }, []);
  const [q, setQ] = useState<QuoteData | null>(null);
  const [surveyId, setSurveyId] = useState<number | null>(surveyParam ? Number(surveyParam) : null);
  const [docNo, setDocNo] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  // ตัวเลือกแพ็กเกจ 3 ขั้น
  const [phase, setPhase] = useState<1 | 3 | null>(null);
  const [brand, setBrand] = useState<string | null>(null);
  const [notesText, setNotesText] = useState("");
  // ใบใหม่ที่ยังไม่ได้เลือกลูกค้า: เช็กเบอร์ว่ามีลูกค้าในระบบแล้วไหม (กันลูกค้าซ้ำ)
  const [match, setMatch] = useState<Match | null>(null);
  const [linkedByMatch, setLinkedByMatch] = useState(false);
  const [incomplete, setIncomplete] = useState(false); // แก้ร่างที่ยังไม่ครบ (ยังไม่มีเลขที่ใบ)
  const isNewCustomer = (!id || incomplete) && !surveyId;
  // ช่องที่ยังขาด — ขึ้นกรอบแดง + บอกครบทุกช่องในครั้งเดียว
  const [missing, setMissing] = useState<{ fields: string[]; problems: string[] } | null>(null);
  // กล่อง "ยังขาด" อัปเดตตามที่กรอก — กรอกครบแล้วหายเอง
  const checkRef = useRef<() => { fields: string[]; problems: string[] }>(() => ({ fields: [], problems: [] }));
  useEffect(() => {
    if (!missing) return;
    const now = checkRef.current();
    setMissing(now.fields.length || now.problems.length ? now : null);
  }, [q, match, surveyId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    (async () => {
      try {
        const [st, me] = await Promise.all([
          api.get<{ settings: QuoteSettings | null }>("/quotes/settings"),
          api.get<{ branch: string | null; full: boolean; canCreate: boolean }>("/quotes/me"),
        ]);
        if (!st.settings) throw new ApiError(400, "ยังไม่ได้ตั้งค่าใบเสนอราคา — ให้เจ้าของตั้งค่าก่อน");
        if (!me.full && !me.branch) throw new ApiError(400, "คุณยังไม่มีสาขาสำหรับออกใบเสนอราคา — ให้เจ้าของตั้งสาขาให้ก่อน");
        setSettings(st.settings);
        setFull(me.full);
        let data = emptyQuote(st.settings, me.branch);
        const sourceId = id || copyParam;
        if (sourceId) {
          const r = await api.get<{ quote: QuoteRow }>(`/quotes/${sourceId}`);
          const d = r.quote.data!;
          if (id && !r.quote.canEdit) throw new ApiError(403, "คุณแก้ใบนี้ไม่ได้");
          data = { ...data, ...d, customer: { ...data.customer, ...d.customer } };
          if (id) {
            setDocNo(r.quote.docNo);
            setIncomplete(!r.quote.docNo);
          } else {
            // คัดลอก: วันที่ใหม่ เงื่อนไขปัจจุบัน
            data.issueDate = bangkokToday();
            data.notes = notesFor(st.settings, st.settings.packages.find((p) => p.id === d.main?.[0]?.pkgId)?.kw ?? d.systemKw);
            data.priceMode = "ex";
            data.surveyDep = 5000;
            delete data.company;
            delete data.bank;
          }
          setSurveyId(r.quote.surveyId);
        } else if (surveyParam) {
          const r = await api.get<{ survey: Survey }>(`/surveys/${surveyParam}`);
          const sv = r.survey;
          const phone = parsePhones(sv.customer_phone).find((p) => p.valid);
          data.customer = {
            ...data.customer,
            name: sv.customer_name || "",
            phone: phone ? phone.display : sv.customer_phone || "",
            address: sv.customer_address || "",
            regNo: sv.pp_ref || data.customer.regNo || "",
            sales: sv.sales_name || "",
          };
        }
        if (!me.full && !data.customer.sales && staff?.role === "sales") data.customer.sales = staff.name;
        // ตั้งตัวเลือก phase/ยี่ห้อ ตามแพ็กเกจที่เลือกไว้
        const pkg = st.settings.packages.find((p) => p.id === data.main[0]?.pkgId);
        if (pkg) {
          setPhase(pkg.phase);
          setBrand(pkg.brand);
        }
        setNotesText(data.notes.join("\n"));
        setQ(data);
      } catch (err) {
        setLoadError(err instanceof ApiError ? err.message : "โหลดข้อมูลไม่สำเร็จ");
      }
    })();
  }, [id, copyParam, surveyParam]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const pkgs = useMemo(() => settings?.packages ?? [], [settings]);
  const selectedPkg: Pkg | null = useMemo(() => pkgs.find((p) => p.id === q?.main[0]?.pkgId) ?? null, [pkgs, q]);
  // เปลี่ยนขนาดระบบ (3 kW ↔ 5 kW ขึ้นไป) → สลับหมายเหตุเป็นชุดของขนาดนั้น
  // ถ้าหมายเหตุในใบถูกแก้เองแล้ว (ไม่ตรงกับชุดไหนเลย) จะไม่ทับ
  const lastPkg = useRef<string | null>(null); // null = ยังไม่โหลดใบ
  useEffect(() => {
    if (!q || !settings) return;
    const key = selectedPkg?.id ?? "";
    // ตอนเปิดใบ (ใบเดิม/ใบใหม่) แค่จำแพ็กเกจไว้ ไม่เปลี่ยนหมายเหตุ — ใบเก่าคงหมายเหตุเดิม
    if (lastPkg.current === null || key === lastPkg.current) {
      lastPkg.current = key;
      return;
    }
    lastPkg.current = key;
    if (!selectedPkg) return;
    const want = notesFor(settings, Number(selectedPkg.kw));
    const norm = (t: string) => t.split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim()).join("\n");
    const cur = norm(notesText);
    if (cur === norm(want.join("\n"))) return;
    const defaults = [settings.notes, settings.notesSmall || []].map((n) => norm(n.join("\n")));
    if (defaults.includes(cur)) setNotesText(want.join("\n"));
  }, [selectedPkg?.id, !!q]); // eslint-disable-line react-hooks/exhaustive-deps

  const totals = useMemo(() => (q ? computeTotals({ ...q, systemKw: selectedPkg ? Number(selectedPkg.kw) : q.systemKw }) : null), [q, selectedPkg]);

  if (!can(staff, "quotes.create")) return <Navigate to="/" replace />;
  const phoneDigits = q ? (formatThaiPhone(q.customer.phone) || "").replace(/\D/g, "") : "";
  useEffect(() => {
    if (id || (surveyId && !linkedByMatch)) return;
    if (linkedByMatch) {
      // เปลี่ยนเบอร์หลังกด "ใช้คนนี้" → ยกเลิกการผูก ให้เช็กใหม่
      setSurveyId(null);
      setLinkedByMatch(false);
    }
    setMatch(null);
    if (!phoneDigits) return;
    const t = setTimeout(() => {
      api
        .get<{ customers: Match[] }>(`/quotes/customers?q=${phoneDigits}`)
        .then((r) => setMatch(r.customers.find((x) => parsePhones(x.customer_phone).some((p) => p.number === phoneDigits)) ?? null))
        .catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [phoneDigits]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loadError)
    return (
      <div className="space-y-3">
        <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{loadError}</p>
        <button onClick={() => navigate(-1)} className="text-sm text-brand-navy hover:underline">
          ← กลับ
        </button>
      </div>
    );
  if (!settings || !q || !totals) return <p className="text-sm text-gray-400">กำลังโหลด...</p>;

  function update(fn: (d: QuoteData) => void) {
    setQ((prev) => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      fn(next);
      return next;
    });
    setDirty(true);
    setError("");
  }

  // ---- เลือกแพ็กเกจ ----
  const phases = [...new Set(pkgs.map((p) => p.phase))].sort();
  const brands = [...new Set(pkgs.filter((p) => p.phase === phase).map((p) => p.brand))];
  const sizes = pkgs.filter((p) => p.phase === phase && p.brand === brand).sort((a, b) => a.kw - b.kw);

  function applyPackage(p: Pkg | null) {
    update((d) => {
      const custom = d.main.filter((l) => !l.pkgId);
      d.main = p ? [packageLine(p), ...custom] : custom;
      // อุปกรณ์เสริม: ตัดที่ไม่เข้ากับขนาดใหม่ออก, ปรับจำนวนแผง
      d.opts = d.opts
        .filter((l) => {
          if (!l.catId) return true;
          const c = settings!.catalog.find((x) => x.id === l.catId);
          return c ? catalogFits(c, p) : false;
        })
        .map((l) => {
          const c = l.catId ? settings!.catalog.find((x) => x.id === l.catId) : null;
          return c?.perPanel ? { ...l, qty: p?.panels || 0 } : l;
        });
    });
  }
  // เปลี่ยน phase/ยี่ห้อ: ถ้ามีขนาดเดิมให้สลับตาม ถ้าไม่มีให้ล้าง
  function switchTo(nextPhase: 1 | 3 | null, nextBrand: string | null) {
    setPhase(nextPhase);
    setBrand(nextBrand);
    if (!selectedPkg) return;
    const same = pkgs.find((p) => p.phase === nextPhase && p.brand === nextBrand && Number(p.kw) === Number(selectedPkg.kw));
    if (same) applyPackage(same);
    else applyPackage(null);
  }

  // ---- อุปกรณ์เสริม ----
  const fitCatalog = selectedPkg ? settings.catalog.filter((c) => catalogFits(c, selectedPkg)) : [];

  function applyMatch(m: Match) {
    update((d) => {
      d.customer.name = m.customer_name || d.customer.name;
      if (m.customer_address) d.customer.address = m.customer_address;
      if (m.pp_ref && !d.customer.regNo) d.customer.regNo = m.pp_ref;
    });
    setSurveyId(m.id);
    setLinkedByMatch(true);
    setMatch(null);
  }

  function toggleCat(catId: string, on: boolean) {
    const c = settings!.catalog.find((x) => x.id === catId)!;
    update((d) => {
      if (on) d.opts.push({ desc: c.name, qty: c.perPanel ? selectedPkg?.panels || 0 : 1, unit: c.unit, price: c.price, disc: 0, inc: 1, lock: 1, catId: c.id });
      else d.opts = d.opts.filter((l) => l.catId !== catId);
    });
  }

  // ตรวจทุกช่องพร้อมกัน: fields = ขาด (บันทึกเป็นร่างได้ ยกเว้นชื่อ), problems = กรอกผิด (ต้องแก้ก่อน)
  function check() {
    const cu = q!.customer;
    const fields: string[] = [];
    const problems: string[] = [];
    if (!cu.name.trim()) fields.push("ชื่อลูกค้า");
    if (!cu.phone.trim()) fields.push("เบอร์โทร");
    else if (!formatThaiPhone(cu.phone)) problems.push("เบอร์โทรไม่ถูกต้อง (เบอร์ไทย 9-10 หลัก ขึ้นต้นด้วย 0)");
    if (isNewCustomer && !match && !cu.address.trim()) fields.push("ที่อยู่");
    if (!q!.main.length) fields.push("แพ็กเกจ");
    if (cu.taxId && !formatTaxId(cu.taxId)) problems.push("เลขผู้เสียภาษีต้องมี 13 หลัก");
    if (totals && totals.net < 0) problems.push("ส่วนลดเกินยอดรวม — ยอดติดลบไม่ได้");
    return { fields, problems };
  }
  checkRef.current = check;

  async function save(asDraft = false) {
    if (!q) return;
    const found = check();
    // ร่างได้เมื่อมีชื่อลูกค้า และไม่มีช่องที่กรอกผิด (เฉพาะใบใหม่ / ร่างที่ยังไม่มีเลขที่ใบ)
    const draftOk = (!id || incomplete) && !found.fields.includes("ชื่อลูกค้า") && !found.problems.length;
    if ((found.fields.length || found.problems.length) && !(asDraft && draftOk)) {
      setMissing(found);
      setError("");
      const first = found.problems.length ? null : FIELD_IDS[found.fields[0]];
      document.getElementById(first ?? (found.problems[0]?.startsWith("เบอร์") ? "qf-phone" : "qf-save"))?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setMissing(null);
    setSaving(true);
    setError("");
    try {
      const body = { surveyId, quote: { ...q, notes: notesText.split("\n") }, allowIncomplete: asDraft };
      const r = id ? await api.put<{ quote: QuoteRow }>(`/quotes/${id}`, body) : await api.post<{ quote: QuoteRow }>("/quotes", body);
      setDirty(false);
      navigate(`/quotes/${r.quote.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "บันทึกไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  // กลับ: ยังไม่ได้บันทึก → ถามก่อน (ข้อมูลที่กรอกจะหาย)
  function goBack() {
    if (dirty && !window.confirm("ยังไม่ได้บันทึก — ออกจากหน้านี้เลยไหม?\nข้อมูลที่กรอกไว้จะหาย (ถ้ายังไม่ครบ กด \"บันทึกเป็นร่าง\" ไว้ก่อนได้)")) return;
    navigate(-1);
  }
  const bad = (field: string) => (missing?.fields.includes(field) ? " !border-red-400 ring-2 ring-red-200" : "");

  const c = q.customer;
  const phoneBad = c.phone.trim() !== "" && !formatThaiPhone(c.phone);
  const taxBad = c.taxId.trim() !== "" && !formatTaxId(c.taxId);

  return (
    <div className="space-y-4 pb-40">
      <div className="flex items-center justify-between">
        <button onClick={goBack} className="text-sm text-brand-navy hover:underline">
          ← กลับ
        </button>
        {surveyId && (
          <Link to={`/surveys/${surveyId}`} className="text-xs text-gray-500 hover:underline">
            ดูข้อมูลลูกค้า
          </Link>
        )}
      </div>
      <div>
        <h1 className="text-xl font-bold text-brand-navy">{id ? "แก้ใบเสนอราคา" : "สร้างใบเสนอราคา"}</h1>
        <p className="text-xs text-gray-500">{docNo ? `เลขที่ ${docNo}` : incomplete ? "ร่าง · ยังไม่มีเลขที่ใบ — ออกเลขให้เมื่อกรอกครบ" : "เลขที่ใบจะออกให้อัตโนมัติเมื่อบันทึก"}</p>
      </div>
      {id && (q.sig?.issuer || q.sig?.approver) && (
        <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
          ใบนี้ลงนามแล้ว — ถ้าแก้ชื่อหรือที่อยู่ลูกค้า วันที่ออก วันยืนราคา รายการ ราคา ส่วนลด VAT วิธีชำระ หรือหมายเหตุ ลายเซ็นจะถูกยกเลิก ต้องเซ็นใหม่
        </p>
      )}

      {/* ลูกค้า */}
      <section className={card}>
        <h2 className="mb-3 font-semibold text-gray-800">ลูกค้า</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">ชื่อลูกค้า *</span>
            <input id="qf-name" className={input + bad("ชื่อลูกค้า")} value={c.name} maxLength={200} onChange={(e) => update((d) => void (d.customer.name = e.target.value))} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">เบอร์โทร *</span>
            <input
              id="qf-phone"
              className={input + bad("เบอร์โทร")}
              value={c.phone}
              inputMode="tel"
              maxLength={20}
              onChange={(e) => update((d) => void (d.customer.phone = e.target.value))}
              onBlur={() => {
                const f = formatThaiPhone(c.phone);
                if (f && f !== c.phone) update((d) => void (d.customer.phone = f));
              }}
            />
            {phoneBad && <span className="mt-1 block text-xs text-amber-600">เบอร์ไทย 9-10 หลัก ขึ้นต้นด้วย 0</span>}
          </label>
          {match && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:col-span-2">
              <span>
                เบอร์นี้มีลูกค้าแล้ว: <b>{match.customer_name || "(ไม่มีชื่อ)"}</b>
                {match.customer_code ? ` · ${match.customer_code}` : ""} — ใบนี้จะผูกกับลูกค้าคนนี้
              </span>
              <button type="button" onClick={() => applyMatch(match)} className="rounded-lg bg-amber-600 px-3 py-1 font-semibold text-white">
                ใช้ข้อมูลคนนี้
              </button>
            </div>
          )}
          {linkedByMatch && (
            <p className="text-xs text-green-700 sm:col-span-2">✓ ผูกกับลูกค้าในระบบแล้ว</p>
          )}
          <label className="block text-sm sm:col-span-2">
            <span className="mb-1 block text-gray-600">ที่อยู่{isNewCustomer && !match ? " *" : ""}</span>
            <textarea id="qf-address" className={input + bad("ที่อยู่")} rows={2} value={c.address} maxLength={500} onChange={(e) => update((d) => void (d.customer.address = e.target.value))} />
            {isNewCustomer && !match && <span className="mt-1 block text-xs text-gray-400">ลูกค้าใหม่ — ระบบจะเพิ่มเข้ารายชื่อลูกค้าให้อัตโนมัติเมื่อบันทึก</span>}
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">อีเมล</span>
            <input className={input} type="email" value={c.email} maxLength={120} onChange={(e) => update((d) => void (d.customer.email = e.target.value))} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">เลขผู้เสียภาษี (ถ้ามี)</span>
            <input
              className={input}
              value={c.taxId}
              inputMode="numeric"
              maxLength={20}
              onChange={(e) => update((d) => void (d.customer.taxId = e.target.value))}
              onBlur={() => {
                const f = formatTaxId(c.taxId);
                if (f && f !== c.taxId) update((d) => void (d.customer.taxId = f));
              }}
            />
            {taxBad && <span className="mt-1 block text-xs text-amber-600">ต้องมี 13 หลัก</span>}
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">เลขคำขอโซลาร์ภาคประชาชน (ถ้ามี)</span>
            <input
              className={input}
              value={c.regNo || ""}
              maxLength={40}
              placeholder="CB-…"
              onChange={(e) => update((d) => void (d.customer.regNo = e.target.value.replace(/\s+/g, "").toUpperCase()))}
            />
            <span className="mt-1 block text-xs text-gray-400">แสดงบน PDF เป็น "เลขที่ลงทะเบียน"</span>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">โครงการ / สถานที่ติดตั้ง</span>
            <input className={input} value={c.project} maxLength={200} onChange={(e) => update((d) => void (d.customer.project = e.target.value))} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-gray-600">ผู้เสนอราคา (เซล)</span>
            <select
              className={input}
              value={c.sales}
              disabled={!full && staff?.role === "sales"}
              onChange={(e) => update((d) => void (d.customer.sales = e.target.value))}
            >
              <option value="">— เลือกชื่อ —</option>
              {c.sales && !salesNames.includes(c.sales) && <option value={c.sales}>{c.sales}</option>}
              {salesNames.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {/* แพ็กเกจ */}
      <section id="qf-package" className={card + (missing?.fields.includes("แพ็กเกจ") ? " ring-2 ring-red-200" : "")}>
        <h2 className="mb-3 font-semibold text-gray-800">แพ็กเกจ</h2>
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 text-xs text-gray-500">1. ระบบไฟ</div>
            <div className="flex flex-wrap gap-2">
              {phases.map((ph) => (
                <button key={ph} type="button" className={chip(phase === ph)} onClick={() => switchTo(ph, brand && pkgs.some((p) => p.phase === ph && p.brand === brand) ? brand : null)}>
                  {ph === 1 ? "1 Phase" : "3 Phase"}
                </button>
              ))}
            </div>
          </div>
          {phase && (
            <div>
              <div className="mb-1.5 text-xs text-gray-500">2. ยี่ห้อ</div>
              <div className="flex flex-wrap gap-2">
                {brands.map((b) => (
                  <button key={b} type="button" className={chip(brand === b)} onClick={() => switchTo(phase, b)}>
                    {b || "ไม่ระบุ"}
                  </button>
                ))}
              </div>
            </div>
          )}
          {phase && brand !== null && (
            <div>
              <div className="mb-1.5 text-xs text-gray-500">3. ขนาด</div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {sizes.map((p) => {
                  const on = selectedPkg?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPackage(on ? null : p)}
                      className={`rounded-xl border p-3 text-left transition ${on ? "border-brand-navy bg-brand-navy text-white" : "border-gray-200 bg-white hover:border-brand-navy/40"}`}
                    >
                      <div className="font-semibold">{bahtShort(p.kw)} kW</div>
                      <div className={`text-xs ${on ? "text-white/80" : "text-gray-500"}`}>{p.panels} แผง</div>
                      <div className={`mt-1 text-sm font-medium ${on ? "text-white" : "text-brand-navy"}`}>
                        {p.price > 0 ? `฿${bahtShort(p.price)}` : "ยังไม่ตั้งราคา"}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* รายการหลัก */}
        {q.main.length > 0 && (
          <div className="mt-4 space-y-2">
            {q.main.map((l, i) => (
              <LineEditor
                key={i}
                line={l}
                full={full}
                onChange={(nl) => update((d) => void (d.main[i] = nl))}
                onRemove={full && (i > 0 || !l.pkgId) ? () => update((d) => void d.main.splice(i, 1)) : undefined}
              />
            ))}
          </div>
        )}
        {full && (
          <button
            type="button"
            onClick={() => update((d) => void d.main.push({ desc: "", qty: 1, unit: "ชุด", price: 0, disc: 0, inc: 1 }))}
            className="mt-3 text-sm font-medium text-brand-navy hover:underline"
          >
            + เพิ่มรายการเอง
          </button>
        )}
      </section>

      {/* อุปกรณ์เสริม */}
      {(!selectedPkg || fitCatalog.length > 0 || full || q.opts.some((l) => !l.catId)) && (
        <section className={card}>
          <h2 className="mb-3 font-semibold text-gray-800">อุปกรณ์เสริม</h2>
          {!selectedPkg && <p className="text-sm text-gray-400">เลือกแพ็กเกจก่อน แล้วอุปกรณ์เสริมจะขึ้นตามยี่ห้อและขนาด</p>}
          <div className="space-y-2">
            {fitCatalog.map((cat) => {
              const idx = q.opts.findIndex((l) => l.catId === cat.id);
              const l = idx >= 0 ? q.opts[idx] : null;
              return (
                <div key={cat.id} className={`rounded-xl border p-3 ${l ? "border-brand-navy/40 bg-brand-navy/[0.03]" : "border-gray-200"}`}>
                  <label className="flex cursor-pointer items-start gap-3">
                    <input type="checkbox" className="mt-1 h-4 w-4 accent-brand-navy" checked={!!l} onChange={(e) => toggleCat(cat.id, e.target.checked)} />
                    <span className="flex-1">
                      <span className="block text-sm font-medium text-gray-800">{cat.name.split("\n")[0]}</span>
                      {l && cat.name.includes("\n") && (
                        <span className="block whitespace-pre-line text-xs text-gray-400">{cat.name.split("\n").slice(1).join("\n")}</span>
                      )}
                      <span className="text-xs text-gray-500">
                        ฿{bahtShort(cat.price)} / {cat.unit}
                        {cat.perPanel ? ` × จำนวนแผง${selectedPkg ? ` (${selectedPkg.panels})` : ""}` : ""}
                      </span>
                    </span>
                    {l && <span className="text-sm font-semibold text-brand-navy">฿{bahtShort(lineAmount(l))}</span>}
                  </label>
                  {l && (
                    <div className="mt-2 flex flex-wrap items-center gap-3 pl-7 text-sm">
                      {!cat.perPanel && (
                        <label className="flex items-center gap-1.5">
                          จำนวน
                          <input
                            type="number"
                            min={1}
                            className="w-20 rounded-lg border border-gray-200 px-2 py-1"
                            value={l.qty}
                            onChange={(e) => update((d) => void (d.opts[idx].qty = Math.max(1, Math.round(Number(e.target.value) || 1))))}
                          />
                          {cat.unit}
                        </label>
                      )}
                      {full ? (
                        <IncPicker value={l.inc} onChange={(v) => update((d) => void (d.opts[idx].inc = v))} />
                      ) : l.inc === 2 ? (
                        <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-600">ฟรี</span>
                      ) : (
                        <label className="flex items-center gap-1.5 text-gray-600">
                          <input type="checkbox" className="accent-brand-navy" checked={l.inc === 1} onChange={(e) => update((d) => void (d.opts[idx].inc = e.target.checked ? 1 : 0))} />
                          รวมในยอด
                        </label>
                      )}
                      {full && (
                        <label className="flex items-center gap-1.5">
                          ราคา
                          <input
                            type="number"
                            className="w-28 rounded-lg border border-gray-200 px-2 py-1"
                            value={l.price}
                            onChange={(e) => update((d) => void (d.opts[idx].price = Number(e.target.value) || 0))}
                          />
                        </label>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {q.opts.some((l) => !l.catId) && (
            <div className="mt-3 space-y-2">
              <p className="text-xs font-semibold text-gray-500">รายการที่พิมพ์เอง{full ? "" : " (แก้ได้เฉพาะแอดมิน/ผู้ช่วย)"}</p>
              {q.opts.map((l, i) =>
                l.catId ? null : (
                  <LineEditor
                    key={i}
                    line={l}
                    full={full}
                    withInc
                    onChange={(nl) => update((d) => void (d.opts[i] = nl))}
                    onRemove={full ? () => update((d) => void d.opts.splice(i, 1)) : undefined}
                  />
                )
              )}
            </div>
          )}
          {full && (
            <button
              type="button"
              onClick={() => update((d) => void d.opts.push({ desc: "", qty: 1, unit: "ชุด", price: 0, disc: 0, inc: 0 }))}
              className="mt-3 text-sm font-medium text-brand-navy hover:underline"
            >
              + เพิ่มรายการเสริมเอง
            </button>
          )}
          <p className="mt-2 text-xs text-gray-400">ไม่รวม = แสดงเป็นตัวเลือกในใบ แต่ไม่นับรวมยอด{full ? " · ฟรี = แสดงมูลค่า แต่ไม่คิดเงิน" : ""}</p>
        </section>
      )}

      {/* การชำระเงิน */}
      <section className={card}>
        <h2 className="mb-3 font-semibold text-gray-800">การชำระเงิน</h2>
        <div className="flex gap-2">
          <button type="button" className={chip(q.payMode === "cash")} onClick={() => update((d) => void (d.payMode = "cash"))}>
            เงินสด 3 งวด
          </button>
          <button
            type="button"
            className={chip(q.payMode === "loan")}
            onClick={() =>
              update((d) => {
                d.payMode = "loan";
                if (!d.loanBank) d.loanBank = settings?.loanBanks?.[0]?.id;
              })
            }
          >
            สินเชื่อธนาคาร
          </button>
        </div>
        {q.payMode === "cash" ? (
          <div className="mt-3 space-y-1 text-sm">
            {totals.installments.map((it) => (
              <div key={it.label} className="flex justify-between text-gray-600">
                <span>{it.label}</span>
                <span className="font-medium text-gray-800">{baht(it.amount)}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-3">
            <div className="flex flex-wrap gap-2">
              {(settings?.loanBanks || []).map((b) => (
                <button key={b.id} type="button" className={chip(q.loanBank === b.id)} onClick={() => update((d) => void (d.loanBank = b.id))}>
                  {b.label}
                </button>
              ))}
            </div>
            {(() => {
              const b = settings?.loanBanks?.find((x) => x.id === q.loanBank);
              if (!b) return null;
              return b.number ? (
                <p className="mt-2 text-xs text-gray-500">
                  ในใบจะแสดงบัญชี {b.name || b.label} เลขที่ {b.number}
                </p>
              ) : (
                <p className="mt-2 text-xs text-amber-700">ยังไม่ได้ใส่เลขบัญชี {b.label} — ในใบจะไม่แสดงช่องทางชำระเงิน (เจ้าของใส่ได้ที่ตั้งค่าใบเสนอราคา)</p>
              );
            })()}
            <input className={`${input} mt-3`} value={q.loanText} maxLength={300} onChange={(e) => update((d) => void (d.loanText = e.target.value))} />
          </div>
        )}
      </section>

      {/* ตั้งค่าใบ (เฉพาะคนแก้ราคาได้) */}
      {full && (
        <section className={card}>
          <h2 className="mb-3 font-semibold text-gray-800">รายละเอียดใบ</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block text-gray-600">สาขา</span>
              <select
                className={input}
                value={q.branch.code}
                onChange={(e) => {
                  const b = settings.branches.find((x) => x.code === e.target.value)!;
                  update((d) => void (d.branch = { code: b.code, name: b.name }));
                }}
              >
                {settings.branches.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.code} {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-gray-600">วันที่ออก</span>
              <input type="date" className={input} value={q.issueDate} onChange={(e) => e.target.value && update((d) => void (d.issueDate = e.target.value))} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-gray-600">ยืนราคา (วัน) — ถึง {addDays(q.issueDate, q.validDays)}</span>
              <input type="number" min={0} max={365} className={input} value={q.validDays} onChange={(e) => update((d) => void (d.validDays = Math.max(0, Math.min(365, Math.round(Number(e.target.value) || 0)))))} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-gray-600">ส่วนลดท้ายบิล (บาท)</span>
              <input type="number" min={0} className={input} value={q.billDisc} onChange={(e) => update((d) => void (d.billDisc = Math.max(0, Number(e.target.value) || 0)))} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-gray-600">VAT (%)</span>
              <input type="number" min={0} max={30} className={input} value={q.vat} onChange={(e) => update((d) => void (d.vat = Math.max(0, Math.min(30, Number(e.target.value) || 0))))} />
            </label>
            {q.priceMode === "inc" && (
              <p className="self-end text-xs text-amber-700">ใบนี้มาจากระบบเดิม ราคาที่ใส่รวม VAT แล้ว (ระบบใหม่บวก VAT ให้เองทุกใบ)</p>
            )}
            <label className="block text-sm sm:col-span-2">
              <span className="mb-1 block text-gray-600">หมายเหตุ (บรรทัดละข้อ เว้นวรรคหน้า = ข้อย่อย)</span>
              <textarea
                className={`${input} font-mono text-xs`}
                rows={8}
                value={notesText}
                onChange={(e) => {
                  setNotesText(e.target.value);
                  setDirty(true);
                }}
              />
            </label>
          </div>
        </section>
      )}

      {/* แถบยอดรวม + ปุ่มบันทึก — ข้อความเตือนอยู่เหนือปุ่ม จะได้เห็นทันทีที่กด */}
      <div id="qf-save" className="fixed inset-x-0 bottom-16 z-20 mx-auto max-w-md px-4 md:bottom-4 md:left-56 md:max-w-3xl">
        {missing && (
          <div className="mb-2 rounded-2xl bg-white p-3 text-sm shadow-lg ring-1 ring-red-200">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 space-y-0.5 text-red-700">
                {missing.fields.length > 0 && (
                  <p>
                    ยังขาด: <b>{missing.fields.join(", ")}</b>
                  </p>
                )}
                {missing.problems.map((t) => (
                  <p key={t}>{t}</p>
                ))}
              </div>
              <button type="button" onClick={() => setMissing(null)} aria-label="ปิด" className="px-1 text-lg leading-none text-gray-400">
                ×
              </button>
            </div>
            {(!id || incomplete) && !missing.problems.length && !missing.fields.includes("ชื่อลูกค้า") && (
              <div className="mt-2 flex items-center gap-2 border-t border-gray-100 pt-2">
                <p className="min-w-0 flex-1 text-xs text-gray-500">เก็บไว้ก่อนได้ — ยังไม่ออกเลขที่ใบ และยังดาวน์โหลด PDF ไม่ได้จนกว่าจะกรอกครบ</p>
                <button
                  type="button"
                  onClick={() => save(true)}
                  disabled={saving}
                  className="flex-shrink-0 rounded-xl bg-gray-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
                >
                  บันทึกเป็นร่าง
                </button>
              </div>
            )}
          </div>
        )}
        {error && <p className="mb-2 rounded-2xl bg-red-50 p-3 text-sm text-red-700 shadow-lg">{error}</p>}
        <div className="flex items-center gap-3 rounded-2xl bg-brand-navy px-4 py-3 text-white shadow-lg">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] text-white/70">
              ยอดชำระสุทธิ {q.vat > 0 ? `(รวม VAT ${bahtShort(q.vat)}%)` : ""}
            </div>
            <div className="truncate text-lg font-bold">฿{baht(totals.total)}</div>
          </div>
          <button
            type="button"
            onClick={() => save()}
            disabled={saving}
            className="rounded-xl bg-brand-red px-5 py-2.5 text-sm font-semibold text-white shadow hover:opacity-90 disabled:opacity-60"
          >
            {saving ? "กำลังบันทึก..." : "บันทึก"}
          </button>
        </div>
      </div>
    </div>
  );
}

// อุปกรณ์เสริม: รวมในยอด / ไม่รวม / ฟรี (เฉพาะคนแก้ราคาได้)
function IncPicker({ value, onChange }: { value: Line["inc"]; onChange: (v: Line["inc"]) => void }) {
  const opts: [Line["inc"], string][] = [
    [1, "รวมในยอด"],
    [0, "ไม่รวม"],
    [2, "ฟรี"],
  ];
  return (
    <span className="inline-flex overflow-hidden rounded-lg border border-gray-200 text-xs">
      {opts.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={`px-2 py-1 ${value === v ? (v === 2 ? "bg-red-600 text-white" : "bg-brand-navy text-white") : "bg-white text-gray-600 hover:bg-gray-50"}`}
        >
          {label}
        </button>
      ))}
    </span>
  );
}

const FIELD_IDS: Record<string, string> = { ชื่อลูกค้า: "qf-name", เบอร์โทร: "qf-phone", ที่อยู่: "qf-address", แพ็กเกจ: "qf-package" };

// บรรทัดรายการ — เซลเห็นอย่างเดียว, คนแก้ราคาได้แก้ทุกช่อง
function LineEditor({ line, full, withInc, onChange, onRemove }: { line: Line; full: boolean; withInc?: boolean; onChange: (l: Line) => void; onRemove?: () => void }) {
  const [title, ...rest] = line.desc.split("\n");
  if (!full)
    return (
      <div className="rounded-xl bg-gray-50 p-3 text-sm">
        <div className="flex justify-between gap-3">
          <span className="font-medium text-gray-800">{title}</span>
          <span className="shrink-0 font-semibold text-brand-navy">{withInc && line.inc === 2 ? "ฟรี" : withInc && !line.inc ? "ไม่รวมในยอด" : `฿${bahtShort(lineAmount(line))}`}</span>
        </div>
        {rest.length > 0 && <p className="mt-1 whitespace-pre-line text-xs text-gray-500">{rest.join("\n")}</p>}
      </div>
    );
  const set = (patch: Partial<Line>) => onChange({ ...line, ...patch });
  return (
    <div className="space-y-2 rounded-xl border border-gray-200 p-3 text-sm">
      <textarea
        className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm"
        rows={Math.min(8, Math.max(2, line.desc.split("\n").length))}
        value={line.desc}
        placeholder="รายละเอียด"
        onChange={(e) => set({ desc: e.target.value })}
      />
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          จำนวน
          <input type="number" className="w-16 rounded-lg border border-gray-200 px-2 py-1" value={line.qty} onChange={(e) => set({ qty: Number(e.target.value) || 0 })} />
        </label>
        <input className="w-16 rounded-lg border border-gray-200 px-2 py-1" value={line.unit} onChange={(e) => set({ unit: e.target.value })} />
        <label className="flex items-center gap-1">
          ราคา
          <input type="number" className="w-28 rounded-lg border border-gray-200 px-2 py-1" value={line.price} onChange={(e) => set({ price: Number(e.target.value) || 0 })} />
        </label>
        <label className="flex items-center gap-1">
          ส่วนลด
          <input type="number" min={0} className="w-24 rounded-lg border border-gray-200 px-2 py-1" value={line.disc} onChange={(e) => set({ disc: Math.max(0, Number(e.target.value) || 0) })} />
        </label>
        {withInc && <IncPicker value={line.inc} onChange={(v) => set({ inc: v })} />}
        <span className="ml-auto font-semibold text-brand-navy">{withInc && line.inc === 2 ? <span className="text-red-600">ฟรี</span> : `฿${bahtShort(lineAmount(line))}`}</span>
        {onRemove && (
          <button type="button" onClick={onRemove} className="text-xs text-red-600 hover:underline">
            ลบ
          </button>
        )}
      </div>
    </div>
  );
}
