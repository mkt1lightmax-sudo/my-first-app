import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { api, ApiError } from "../../lib/api";
import {
  SLOTS,
  getFix,
  photoUrl,
  requiredMissing,
  stampPhoto,
  uploadPhoto,
  type Fix,
  type SiteJob,
  type SiteSettings,
  type SiteSig,
  type SlotDef,
} from "../../lib/siteSurvey";
import { printSiteSurvey, ROOF_SHAPES } from "../../lib/siteSurveyPaper";
import { can, isOwner } from "../../lib/permissions";
import { goBack } from "../../lib/goBack";
import SignaturePad from "./SignaturePad";
import StampCamera from "../photos/StampCamera";
import { ImageViewer } from "../chat/ImageViewer";
import { photoDay, photoTime, safeName, type Shot } from "../../lib/photoFolders";

type Company = { name?: string; address?: string; phone?: string };
type Patch = { data?: Record<string, string>; sig?: Record<string, SiteSig | null>; status?: SiteJob["status"] };
const input = "w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-brand-navy focus:outline-none";
const card = "rounded-2xl border bg-white p-4";

export default function SiteSurveyPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { staff } = useAuth();
  const owner = isOwner(staff); // ลบใบ / ลบรูป: เจ้าของเท่านั้น (คนอื่นกดถ่ายใหม่แทน)
  const [params] = useSearchParams();
  const fromJob = Number(params.get("job")) || 0;
  const back = fromJob ? `/appointments/${fromJob}/edit` : can(staff, "photos.use") ? "/site-surveys" : "/appointments";
  const [job, setJob] = useState<SiteJob | null>(null);
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [company, setCompany] = useState<Company>({});
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<"idle" | "saving" | "saved">("idle");
  const [fix, setFix] = useState<Fix>(null);
  const [gpsAsked, setGpsAsked] = useState(false);
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [signing, setSigning] = useState<"owner" | "engineer" | null>(null);
  const [engineerId, setEngineerId] = useState("");
  const pending = useRef<{ slot: SlotDef; idx: number } | null>(null);
  const [camera, setCamera] = useState<{ slot: SlotDef; idx: number } | null>(null);
  const [viewId, setViewId] = useState<number | null>(null);
  const drawRef = useRef<HTMLInputElement>(null);
  const patch = useRef<Patch | null>(null); // สิ่งที่แก้แล้วยังไม่ได้บันทึก
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    api
      .get<{ job: SiteJob; settings: SiteSettings; company: Company }>(`/site-surveys/${id}`)
      .then((r) => {
        setJob(r.job);
        setSettings(r.settings);
        setCompany(r.company);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "โหลดไม่สำเร็จ"));
    // ขอพิกัดไว้ก่อน (ถามสิทธิ์ครั้งแรก) — ใช้ประทับบนรูป
    getFix().then((f) => {
      setFix(f);
      setGpsAsked(true);
    });
  }, [id]);

  // บันทึกอัตโนมัติ 1.5 วิหลังแก้ — ส่งเฉพาะช่องที่แก้ (2 คนกรอกใบเดียวกันได้ ไม่ทับกัน) ส่งไม่ผ่านเก็บไว้ส่งรอบถัดไป
  const save = useCallback(async () => {
    const p = patch.current;
    if (!p) return;
    patch.current = null;
    setSaved("saving");
    try {
      await api.put(`/site-surveys/${id}`, p);
      setSaved(patch.current ? "saving" : "saved");
      setError("");
    } catch (e) {
      const newer = patch.current as Patch | null;
      patch.current = { ...p, ...newer, data: { ...p.data, ...newer?.data }, sig: { ...p.sig, ...newer?.sig } };
      setError(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ (ไม่มีสัญญาณเน็ต) — อย่าเพิ่งปิดหน้านี้ จะลองใหม่เมื่อเน็ตกลับมา");
      setSaved("idle");
    }
  }, [id]);
  const change = (p: Patch) => {
    patch.current = { ...patch.current, ...p, data: { ...patch.current?.data, ...p.data }, sig: { ...patch.current?.sig, ...p.sig } };
    setSaved("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(save, 1500);
  };
  // ออกจากหน้า / สลับแอป / เน็ตกลับมา → บันทึกทันที ไม่รอ 1.5 วิ
  useEffect(() => {
    const now = () => void save();
    window.addEventListener("online", now);
    document.addEventListener("visibilitychange", now);
    return () => {
      window.removeEventListener("online", now);
      document.removeEventListener("visibilitychange", now);
      clearTimeout(timer.current);
      now();
    };
  }, [save]);

  if (error && !job) return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!job || !settings) return <p className="text-sm text-gray-500">กำลังโหลด…</p>;
  const d = job.data;
  const set = (data: Record<string, string>) => {
    change({ data });
    setJob({ ...job, data: { ...job.data, ...data } });
  };
  const setSig = (role: "owner" | "engineer", sig: SiteSig | null) => {
    change({ sig: { [role]: sig } });
    setJob({ ...job, sig: { ...job.sig, [role]: sig ?? undefined } });
  };

  function shoot(slot: SlotDef, idx: number) {
    if (!slot.drawing) return setCamera({ slot, idx });
    pending.current = { slot, idx };
    drawRef.current?.click();
  }

  async function upload(slot: SlotDef, idx: number, make: () => Promise<Blob>, at: Date, f: Fix) {
    if (!job) return;
    setBusySlot(`${slot.key}-${idx}`);
    setError("");
    try {
      const photos = await uploadPhoto(job.id, slot.key, idx, await make(), at, f);
      setJob((j) => (j ? { ...j, photos } : j));
    } catch (e) {
      setError(e instanceof TypeError ? "ส่งรูปไม่สำเร็จ (ไม่มีสัญญาณเน็ต) — ถ่ายใหม่อีกครั้ง" : e instanceof Error ? e.message : "ส่งรูปไม่สำเร็จ");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setBusySlot(null);
    }
  }

  // รูปวาด/ถ่ายจากกระดาษ: เลือกจากเครื่อง ไม่ประทับเวลา
  function onDrawing(file: File | undefined) {
    const p = pending.current;
    if (drawRef.current) drawRef.current.value = "";
    if (file && p) void upload(p.slot, p.idx, () => stampPhoto(file, null), new Date(), null);
  }

  function onShot(s: Shot) {
    if (!camera) return;
    if (s.fix) setFix(s.fix);
    setCamera(null);
    URL.revokeObjectURL(s.url);
    void upload(camera.slot, camera.idx, async () => s.blob, s.at, s.fix);
  }

  async function removePhoto(slot: string, idx: number) {
    if (!job || !confirm("ลบรูปนี้?")) return;
    const r = await api.delete<{ photos: SiteJob["photos"] }>(`/site-surveys/${job.id}/photos?slot=${slot}&idx=${idx}`);
    setViewId(null);
    setJob((j) => (j ? { ...j, photos: r.photos } : j));
  }

  const missing = requiredMissing(job.photos);
  // รูปทั้งหมดเรียงตามฟอร์ม ใช้เปิดดูเต็มจอแล้วเลื่อนดูต่อกันได้
  const shots = SLOTS.flatMap((s, si) =>
    Array.from({ length: s.count }, (_, i) => ({ id: si * 10 + i, slot: s, idx: i, photo: job.photos[s.key]?.[i] })).flatMap((x) => (x.photo ? [{ ...x, photo: x.photo }] : []))
  );
  const radio = (k: string, opts: [string, string][]) => (
    <div className="flex flex-wrap gap-1.5">
      {opts.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => set({ [k]: d[k] === v ? "" : v })}
          className={`rounded-full border px-3 py-1 text-sm ${d[k] === v ? "border-brand-navy bg-brand-navy text-white" : "border-gray-200 bg-white text-gray-700"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
  const yn = (k: string) => radio(k, [["yes", "มี"], ["no", "ไม่มี"]]);
  const text = (k: string, label: string, unit = "", mode: "text" | "decimal" = "text") => (
    <label className="block">
      <span className="text-xs text-gray-500">{label}</span>
      <div className="flex items-center gap-1.5">
        <input className={input} inputMode={mode} value={d[k] || ""} onChange={(e) => set({ [k]: e.target.value })} />
        {unit && <span className="shrink-0 text-xs text-gray-500">{unit}</span>}
      </div>
    </label>
  );
  const row = (label: string, el: React.ReactNode) => (
    <div>
      <div className="mb-1 text-xs text-gray-500">{label}</div>
      {el}
    </div>
  );

  return (
    <div className="space-y-4 pb-10">
      <input ref={drawRef} type="file" accept="image/*" className="hidden" onChange={(e) => onDrawing(e.target.files?.[0])} />

      <div className="flex items-start gap-3">
        <button type="button" onClick={() => goBack(nav, back)} aria-label="กลับ" className="-ml-2 px-3 py-1 text-2xl leading-7 text-gray-600">
          ‹
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold text-gray-900">{d.customerName || "-"}</h1>
          <p className="text-xs text-gray-500">
            SV-{String(job.id).padStart(4, "0")} · {saved === "saving" ? "กำลังบันทึก…" : saved === "saved" ? "บันทึกแล้ว ✓" : "บันทึกอัตโนมัติ"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => !printSiteSurvey(job, settings, company) && setError("เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — อนุญาตป๊อปอัปแล้วลองใหม่")}
          className="rounded-lg bg-brand-navy px-3 py-2 text-sm font-medium text-white"
        >
          📄 PDF
        </button>
      </div>
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {gpsAsked && !fix && (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          ยังไม่ได้พิกัด GPS — เปิด Location ในมือถือ และอนุญาตให้แอปใช้ตำแหน่ง รูปจะได้มีพิกัดประทับ
        </p>
      )}

      {/* ---- รูปถ่าย ---- */}
      <section className={card}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold text-gray-900">รูปถ่าย (แนวนอน มี Time Stamp)</h2>
          <span className={`text-xs ${missing ? "text-amber-700" : "text-green-700"}`}>{missing ? `ขาดอีก ${missing} รูป` : "ครบแล้ว ✓"}</span>
        </div>
        <div className="space-y-3">
          {SLOTS.map((s, si) => (
            <div key={s.key}>
              <div className="mb-1 text-xs font-medium text-gray-700">
                {s.label}
                {s.drawing && <span className="font-normal text-gray-400"> · รูปวาด/ถ่ายจากกระดาษ</span>}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {Array.from({ length: s.count }, (_, i) => {
                  const p = job.photos[s.key]?.[i];
                  const busy = busySlot === `${s.key}-${i}`;
                  return p ? (
                    <div key={i} className="relative">
                      <button type="button" onClick={() => setViewId(si * 10 + i)} aria-label={`เปิดดูรูป ${s.label}`} className="block w-full">
                        <img src={photoUrl(p)} alt={s.label} className="aspect-[4/3] w-full rounded-lg border object-cover" />
                      </button>
                      {busy && <span className="absolute inset-x-0 bottom-0 rounded-b-lg bg-black/60 py-1 text-center text-xs text-white">กำลังอัปโหลด…</span>}
                      <div className="absolute right-1 top-1 flex gap-1">
                        <button type="button" disabled={busySlot !== null} onClick={() => shoot(s, i)} className="rounded-full bg-white/90 px-2 py-0.5 text-xs shadow">
                          ถ่ายใหม่
                        </button>
                        {owner && (
                          <button type="button" onClick={() => removePhoto(s.key, i)} className="rounded-full bg-white/90 px-2 py-0.5 text-xs text-red-600 shadow">
                            ✕
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <button
                      key={i}
                      type="button"
                      disabled={busy || busySlot !== null}
                      onClick={() => shoot(s, i)}
                      className="flex aspect-[4/3] w-full flex-col items-center justify-center rounded-lg border-2 border-dashed border-gray-300 bg-gray-50 text-sm text-gray-500 disabled:opacity-60"
                    >
                      {busy ? "กำลังอัปโหลด…" : s.drawing ? "🖼 เลือกรูป" : "📷 ถ่ายรูป"}
                      {s.optional && !busy && <span className="text-[11px] text-gray-400">(ถ้ามี)</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ---- ส่วนที่ 1 ---- */}
      <section className={`${card} space-y-3`}>
        <h2 className="font-semibold text-gray-900">1. ข้อมูลทั่วไป</h2>
        {text("surveyDate", "วันที่สำรวจ (ปี-เดือน-วัน)")}
        {text("customerName", "ชื่อ – นามสกุล/สถานที่ ผู้ขอติดตั้ง")}
        {text("phone", "โทรศัพท์")}
        {text("address", "ที่อยู่")}
        <div className="flex items-end gap-2">
          <div className="flex-1">{text("gps", "พิกัด GPS")}</div>
          <button
            type="button"
            onClick={async () => {
              const f = await getFix();
              if (f) {
                setFix(f);
                set({ gps: `${f.lat.toFixed(6)}, ${f.lng.toFixed(6)}` });
              } else setError("หาพิกัดไม่ได้ — เปิด Location ในมือถือก่อน");
            }}
            className="shrink-0 rounded-lg border px-3 py-2 text-xs"
          >
            📍 ตำแหน่งตอนนี้
          </button>
        </div>
        {text("meterNo", "เลขที่มิเตอร์ของการไฟฟ้า")}
      </section>

      {/* ---- ส่วนที่ 2 ---- */}
      <section className={`${card} space-y-3`}>
        <h2 className="font-semibold text-gray-900">2. การสำรวจพื้นที่หน้างานจริง</h2>
        {row("2.1 รูปแบบการติดตั้ง", radio("installType", [["rooftop", "บนหลังคา"], ["ground", "บนพื้น"], ["floating", "บนแหล่งน้ำ"]]))}
        {text("area", "2.2 พื้นที่ติดตั้ง โดยประมาณ", "ตร.ม.", "decimal")}
        {row("2.3 ระบบ Solar เดิม", yn("existingSolar"))}
        {d.existingSolar === "yes" && (
          <div className="space-y-2 rounded-xl bg-gray-50 p-3">
            {row("รูปแบบโครงการระบบ Solar เดิม", radio("oldType", [["epc", "EPC"], ["other", "อื่น ๆ"]]))}
            {d.oldType === "other" && text("oldTypeOther", "ระบุ")}
            {text("oldKwp", "ขนาดติดตั้งระบบ Solar เดิม", "kWp", "decimal")}
            {text("oldPos", "จุดติดตั้งระบบ Solar เดิม")}
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          {text("roofAge", "อายุหลังคา", "ปี", "decimal")}
          {text("roofArea", "พื้นที่หลังคาจริง", "ตร.ม.", "decimal")}
          {text("roofDir", "หลังคาหันทิศ")}
          {text("floors", "ความสูงอาคาร", "ชั้น", "decimal")}
        </div>
        {row("ช่องแสง", yn("skylight"))}
        {row("ลูกหมุน", yn("ventilator"))}
        {row("ระบบล่อฟ้า", yn("lightning"))}
        {row("ลอนหลังคา", radio("roofSeam", [["lfeet", "L-Feet"], ["klip", "KipLock"]]))}
        {row(
          "รูปทรงหลังคา",
          <div className="grid grid-cols-3 gap-2">
            {[...ROOF_SHAPES, "other"].map((s, i) => (
              <button
                key={s}
                type="button"
                aria-pressed={d.roofShape === s}
                onClick={() => set({ roofShape: d.roofShape === s ? "" : s })}
                className={`flex flex-col items-center justify-end gap-1 rounded-xl border p-2 text-xs ${d.roofShape === s ? "border-brand-navy bg-[#EEF1F8] font-semibold text-brand-navy ring-1 ring-brand-navy" : "border-gray-200 bg-white text-gray-700"}`}
              >
                {s !== "other" && <img src={`/forms/roof-${i + 1}.png`} alt="" className="h-11 w-full object-contain mix-blend-multiply" />}
                {s === "other" ? "อื่นๆ" : s}
              </button>
            ))}
          </div>
        )}
        {d.roofShape === "other" && text("roofShapeOther", "รูปทรงอื่นๆ")}
      </section>

      {/* ---- ส่วนที่ 3 ---- */}
      <section className={`${card} space-y-3`}>
        <h2 className="font-semibold text-gray-900">3. สรุปปริมาณการติดตั้ง</h2>
        {row("ชนิดแผง", radio("panelType", [["n", "N-Type"], ["p", "P-Type"]]))}
        <div className="grid grid-cols-2 gap-2">
          {text("panelCount", "จำนวนแผง", "แผ่น", "decimal")}
          {text("kwp", "รวมขนาดติดตั้ง", "kWp", "decimal")}
          {text("invKw", "อินเวอร์เตอร์ ขนาด", "kW", "decimal")}
          {text("invCount", "จำนวน", "เครื่อง", "decimal")}
          {text("waterPos", "ระบบน้ำ ตำแหน่ง")}
          {text("waterLen", "ความยาว", "เมตร", "decimal")}
          {text("zeroPos", "กันย้อน ตำแหน่ง")}
          {text("zeroType", "ประเภท")}
          {text("injPos", "จุดเชื่อมต่อ ตำแหน่ง")}
          {text("injAt", "ขนาดพิกัด", "AT", "decimal")}
          {text("dcLen", "สาย DC ความยาว", "เมตร", "decimal")}
          {text("dcSize", "ขนาด", "ตร.มม.", "decimal")}
          {text("acLen", "สาย AC ความยาว", "เมตร", "decimal")}
          {text("acSize", "ขนาด", "ตร.มม.", "decimal")}
          {text("commLen", "สายสื่อสาร ความยาว", "เมตร", "decimal")}
          {text("commSize", "ขนาด", "ตร.มม.", "decimal")}
        </div>
        {text("notes", "ข้อมูลอื่น ๆ เพิ่มเติม")}
      </section>

      {/* ---- ลายเซ็น ---- */}
      <section className={`${card} space-y-3`}>
        <h2 className="font-semibold text-gray-900">ลายเซ็น</h2>
        <SigRow
          title="ผู้ว่าจ้าง/เจ้าของ/ผู้แทน"
          sig={job.sig.owner}
          onSign={() => setSigning("owner")}
          onClear={() => setSig("owner", null)}
        />
        <div>
          <select className={input} value={engineerId} onChange={(e) => setEngineerId(e.target.value)}>
            <option value="">— เลือกวิศวกรผู้ตรวจสอบ —</option>
            {settings.engineers.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} {e.license ? `(${e.license})` : ""}
              </option>
            ))}
          </select>
          {!settings.engineers.length && <p className="mt-1 text-xs text-gray-500">ยังไม่มีรายชื่อวิศวกร — เจ้าของระบบเพิ่มได้ที่ ⚙ ตั้งค่า ในหน้ารายการงาน</p>}
        </div>
        <SigRow
          title="วิศวกรผู้ตรวจสอบ"
          sig={job.sig.engineer}
          disabled={!engineerId && !job.sig.engineer}
          onSign={() => setSigning("engineer")}
          onClear={() => setSig("engineer", null)}
        />
      </section>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            const status = job.status === "done" ? "draft" : "done";
            change({ status });
            setJob({ ...job, status });
          }}
          className={`flex-1 rounded-xl py-3 text-sm font-semibold ${job.status === "done" ? "border" : "bg-green-600 text-white"}`}
        >
          {job.status === "done" ? "เปลี่ยนกลับเป็นร่าง" : "✓ สำรวจเสร็จแล้ว"}
        </button>
        {owner && (
          <button
            type="button"
            onClick={async () => {
              if (!confirm("ลบงานสำรวจนี้ทั้งหมด รวมรูปถ่าย?")) return;
              patch.current = null;
              await api.delete(`/site-surveys/${job.id}`);
              nav(back, { replace: true });
            }}
            className="rounded-xl border border-red-200 px-4 text-sm text-red-600"
          >
            ลบงาน
          </button>
        )}
      </div>

      {camera && (
        <StampCamera
          customer={d.customerName || ""}
          address={d.address || ""}
          staff={staff?.name || ""}
          status={camera.slot.label}
          tag="สำรวจ"
          orient="landscape"
          onShot={onShot}
          onClose={() => setCamera(null)}
        />
      )}
      {viewId !== null && (
        <ImageViewer
          images={shots}
          startId={viewId}
          onClose={() => setViewId(null)}
          urlOf={(x) => photoUrl(x.photo)}
          nameOf={(x) => {
            const at = new Date(x.photo.at);
            return `${safeName(d.customerName || "")}-${x.slot.key}-${photoDay(at)}-${photoTime(at)}.jpg`;
          }}
          onDelete={owner ? (x) => void removePhoto(x.slot.key, x.idx) : undefined}
        />
      )}
      {signing && (
        <SignaturePad
          title={signing === "owner" ? `เซ็นชื่อ: ${d.customerName || "เจ้าของ"}` : "เซ็นชื่อ: วิศวกรผู้ตรวจสอบ"}
          onCancel={() => setSigning(null)}
          onDone={(img) => {
            const at = new Date().toISOString();
            if (signing === "owner") setSig("owner", { img, name: d.customerName || "", at });
            else {
              const e = settings.engineers.find((x) => x.id === engineerId);
              setSig("engineer", { img, name: e?.name || job.sig.engineer?.name || "", license: e?.license || job.sig.engineer?.license || "", at });
            }
            setSigning(null);
          }}
        />
      )}
    </div>
  );
}

function SigRow({ title, sig, disabled, onSign, onClear }: { title: string; sig?: { img: string; name: string }; disabled?: boolean; onSign: () => void; onClear: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border p-3">
      <div className="min-w-0 flex-1">
        <div className="text-xs text-gray-500">{title}</div>
        {sig ? <img src={sig.img} alt="ลายเซ็น" className="mt-1 h-12" /> : <div className="text-sm text-gray-400">ยังไม่เซ็น</div>}
        {sig?.name && <div className="text-xs text-gray-600">({sig.name})</div>}
      </div>
      {sig ? (
        <button type="button" onClick={onClear} className="text-xs text-red-600">
          ลบลายเซ็น
        </button>
      ) : (
        <button type="button" disabled={disabled} onClick={onSign} className="rounded-lg bg-brand-navy px-3 py-2 text-sm text-white disabled:opacity-40">
          ✍ เซ็น
        </button>
      )}
    </div>
  );
}
