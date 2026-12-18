import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { isOwner } from "../../lib/permissions";
import { api, ApiError } from "../../lib/api";
import { staffRoleLabel } from "../../lib/staff";

// ตั้งค่าใบเสนอราคา (เจ้าของเท่านั้น): บริษัท ธนาคาร สาขา แพ็กเกจ อุปกรณ์เสริม หมายเหตุ
// ราคาเก็บในฐานข้อมูล ไม่อยู่ในโค้ด

type Pkg = { id: string; name: string; unit: string; price: number; panels: number; phase: 1 | 3; brand: string; kw: number; desc: string };
type Cat = { id: string; name: string; unit: string; price: number; perPanel: 0 | 1; kw: number; brand?: string };
type Settings = {
  company: { name: string; taxId: string; address: string; phone: string; line: string; email: string; web: string };
  bank: { name: string; account: string; number: string };
  loanBanks?: { id: string; label: string; name: string; account: string; number: string }[];
  defaults: { vat: number; validDays: number };
  branches: { code: string; name: string }[];
  packages: Pkg[];
  catalog: Cat[];
  notes: string[];
  notesSmall?: string[];
};
type StaffRow = { id: number; name: string; role: string; is_owner: boolean; quote_branch: string | null };

const EMPTY: Settings = {
  company: { name: "", taxId: "", address: "", phone: "", line: "", email: "", web: "" },
  bank: { name: "", account: "", number: "" },
  defaults: { vat: 7, validDays: 30 },
  branches: [{ code: "00000", name: "สำนักงานใหญ่" }],
  packages: [],
  catalog: [],
  notes: [],
};

const TABS = [
  { key: "company", label: "บริษัท" },
  { key: "packages", label: "แพ็กเกจ" },
  { key: "catalog", label: "อุปกรณ์เสริม" },
  { key: "notes", label: "หมายเหตุ" },
  { key: "branches", label: "สาขา" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const input =
  "w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:border-brand-navy focus:outline-none focus:ring-2 focus:ring-brand-navy/20";
const baht = (n: number) => n.toLocaleString("th-TH", { maximumFractionDigits: 2 });
const newId = (prefix: string, list: { id: string }[]) => {
  let i = list.length + 1;
  while (list.some((x) => x.id === `${prefix}${i}`)) i++;
  return `${prefix}${i}`;
};

export default function QuoteSettingsPage() {
  const { staff } = useAuth();
  const [s, setS] = useState<Settings | null>(null);
  const [tab, setTab] = useState<TabKey>("packages");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [openPkg, setOpenPkg] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ ok: true; settings: Settings | null }>("/quotes/settings")
      .then((d) => setS(d.settings ?? EMPTY))
      .catch(() => setS(EMPTY));
  }, []);

  // เตือนก่อนออกจากหน้า ถ้ายังไม่บันทึก
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  if (!isOwner(staff)) return <Navigate to="/" replace />;
  if (!s) return <p className="text-sm text-gray-400">กำลังโหลด...</p>;

  function update(fn: (draft: Settings) => void) {
    setS((prev) => {
      const next = structuredClone(prev!) as Settings;
      fn(next);
      return next;
    });
    setDirty(true);
    setMsg(null);
  }

  async function save() {
    setSaving(true);
    setMsg(null);
    try {
      const d = await api.put<{ ok: true; settings: Settings }>("/quotes/settings", { settings: s });
      setS(d.settings);
      setDirty(false);
      setMsg({ ok: true, text: "บันทึกแล้ว — ใบที่ออกไปแล้วไม่เปลี่ยนตาม" });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof ApiError ? err.message : "บันทึกไม่สำเร็จ" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pb-24">
      <h1 className="text-xl font-bold text-brand-navy">ตั้งค่าใบเสนอราคา</h1>
      <p className="mt-1 text-sm text-gray-500">เฉพาะเจ้าของ · ราคาทั้งหมดเป็นราคาก่อน VAT</p>

      <div className="mt-4 flex gap-1 overflow-x-auto rounded-xl bg-gray-100 p-1">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${tab === t.key ? "bg-white font-medium text-brand-navy shadow-sm" : "text-gray-500"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="mt-4 space-y-3">
        {tab === "company" && (
          <>
            <Card title="ข้อมูลบริษัท (หัวใบเสนอราคา)">
              <Field label="ชื่อบริษัท">
                <input className={input} value={s.company.name} onChange={(e) => update((d) => void (d.company.name = e.target.value))} />
              </Field>
              <Field label="ที่อยู่">
                <textarea rows={2} className={input} value={s.company.address} onChange={(e) => update((d) => void (d.company.address = e.target.value))} />
              </Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="เลขผู้เสียภาษี">
                  <input className={input} value={s.company.taxId} onChange={(e) => update((d) => void (d.company.taxId = e.target.value))} />
                </Field>
                <Field label="โทร">
                  <input className={input} value={s.company.phone} onChange={(e) => update((d) => void (d.company.phone = e.target.value))} />
                </Field>
                <Field label="LINE">
                  <input className={input} value={s.company.line} onChange={(e) => update((d) => void (d.company.line = e.target.value))} />
                </Field>
                <Field label="อีเมล">
                  <input className={input} value={s.company.email} onChange={(e) => update((d) => void (d.company.email = e.target.value))} />
                </Field>
              </div>
              <Field label="เว็บไซต์">
                <input className={input} value={s.company.web} onChange={(e) => update((d) => void (d.company.web = e.target.value))} />
              </Field>
            </Card>
            <Card title="บัญชีรับชำระ">
              <Field label="ธนาคาร">
                <input className={input} value={s.bank.name} onChange={(e) => update((d) => void (d.bank.name = e.target.value))} />
              </Field>
              <Field label="ชื่อบัญชี">
                <input className={input} value={s.bank.account} onChange={(e) => update((d) => void (d.bank.account = e.target.value))} />
              </Field>
              <Field label="เลขที่บัญชี">
                <input className={input} value={s.bank.number} onChange={(e) => update((d) => void (d.bank.number = e.target.value))} />
              </Field>
            </Card>
            <Card title="บัญชีสำหรับลูกค้ากู้ธนาคาร">
              <p className="mb-2 text-xs text-gray-500">ใบเสนอราคาแบบ "สินเชื่อธนาคาร" จะแสดงบัญชีของธนาคารที่เลือก — เว้นว่างไว้ = ไม่แสดงช่องทางชำระเงิน</p>
              {(s.loanBanks || []).map((b, i) => (
                <div key={b.id} className="mb-3 rounded-xl bg-gray-50 p-3 last:mb-0">
                  <div className="mb-2 text-sm font-semibold text-gray-800">{b.label}</div>
                  <Field label="ชื่อธนาคาร / สาขา">
                    <input className={input} value={b.name} placeholder={`${b.label} สาขา...`} onChange={(e) => update((d) => void (d.loanBanks![i].name = e.target.value))} />
                  </Field>
                  <Field label="ชื่อบัญชี">
                    <input className={input} value={b.account} onChange={(e) => update((d) => void (d.loanBanks![i].account = e.target.value))} />
                  </Field>
                  <Field label="เลขที่บัญชี">
                    <input className={input} value={b.number} onChange={(e) => update((d) => void (d.loanBanks![i].number = e.target.value))} />
                  </Field>
                </div>
              ))}
            </Card>
            <Card title="ค่าเริ่มต้น">
              <div className="grid grid-cols-2 gap-2">
                <Field label="VAT (%)">
                  <input type="number" className={input} value={s.defaults.vat} onChange={(e) => update((d) => void (d.defaults.vat = Number(e.target.value)))} />
                </Field>
                <Field label="ยืนราคา (วัน)">
                  <input type="number" className={input} value={s.defaults.validDays} onChange={(e) => update((d) => void (d.defaults.validDays = Number(e.target.value)))} />
                </Field>
              </div>
            </Card>
          </>
        )}

        {tab === "packages" && (
          <>
            <p className="text-xs text-gray-500">เซลเห็นเฉพาะแพ็กเกจที่ราคามากกว่า 0 · เลือกตามลำดับ ระบบไฟ → ยี่ห้อ → ขนาด</p>
            {s.packages.map((p, i) => (
              <div key={p.id} className="rounded-2xl border border-gray-200 bg-white">
                <button onClick={() => setOpenPkg(openPkg === p.id ? null : p.id)} className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-gray-900">{p.name || "(ยังไม่มีชื่อ)"}</div>
                    <div className="text-xs text-gray-500">
                      {p.phase} Phase · {p.brand || "-"} · {p.kw} kW · {p.panels} แผง
                    </div>
                  </div>
                  <span className={`flex-shrink-0 text-sm font-semibold ${p.price > 0 ? "text-brand-navy" : "text-gray-400"}`}>
                    {p.price > 0 ? baht(p.price) : "ยังไม่ตั้งราคา"}
                  </span>
                </button>
                {openPkg === p.id && (
                  <div className="space-y-2 border-t border-gray-100 px-4 py-3">
                    <Field label="ชื่อแพ็กเกจ">
                      <input className={input} value={p.name} onChange={(e) => update((d) => void (d.packages[i].name = e.target.value))} />
                    </Field>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="ราคา (บาท ก่อน VAT)">
                        <input type="number" className={input} value={p.price} onChange={(e) => update((d) => void (d.packages[i].price = Number(e.target.value)))} />
                      </Field>
                      <Field label="หน่วย">
                        <input className={input} value={p.unit} onChange={(e) => update((d) => void (d.packages[i].unit = e.target.value))} />
                      </Field>
                      <Field label="ระบบไฟ">
                        <select className={input} value={p.phase} onChange={(e) => update((d) => void (d.packages[i].phase = Number(e.target.value) as 1 | 3))}>
                          <option value={1}>1 Phase</option>
                          <option value={3}>3 Phase</option>
                        </select>
                      </Field>
                      <Field label="ยี่ห้อ">
                        <input className={input} value={p.brand} onChange={(e) => update((d) => void (d.packages[i].brand = e.target.value))} />
                      </Field>
                      <Field label="ขนาด (kW)">
                        <input type="number" className={input} value={p.kw} onChange={(e) => update((d) => void (d.packages[i].kw = Number(e.target.value)))} />
                      </Field>
                      <Field label="จำนวนแผง">
                        <input type="number" className={input} value={p.panels} onChange={(e) => update((d) => void (d.packages[i].panels = Number(e.target.value)))} />
                      </Field>
                    </div>
                    <Field label="รายละเอียดในใบเสนอราคา">
                      <textarea rows={8} className={input} value={p.desc} onChange={(e) => update((d) => void (d.packages[i].desc = e.target.value))} />
                    </Field>
                    <button
                      onClick={() => window.confirm(`ลบแพ็กเกจ "${p.name}"?`) && update((d) => void d.packages.splice(i, 1))}
                      className="text-sm text-brand-red"
                    >
                      ลบแพ็กเกจนี้
                    </button>
                  </div>
                )}
              </div>
            ))}
            <button
              onClick={() => {
                const pid = newId("p", s.packages);
                update((d) => void d.packages.push({ id: pid, name: "", unit: "ชุด", price: 0, panels: 0, phase: 1, brand: "", kw: 0, desc: "" }));
                setOpenPkg(pid);
              }}
              className="w-full rounded-2xl border border-dashed border-gray-300 py-3 text-sm text-brand-navy"
            >
              + เพิ่มแพ็กเกจ
            </button>
          </>
        )}

        {tab === "catalog" && (
          <>
            <p className="text-xs text-gray-500">"ตามจำนวนแผง" = จำนวนเท่ากับแผงของแพ็กเกจ (เซลแก้ไม่ได้) · ขนาดระบบ 0 = แสดงทุกขนาด · ยี่ห้อว่าง = แสดงทุกยี่ห้อ</p>
            {s.catalog.map((c, i) => (
              <div key={c.id} className="space-y-2 rounded-2xl border border-gray-200 bg-white p-3">
                <textarea rows={2} className={input} value={c.name} placeholder="ชื่อรายการ" onChange={(e) => update((d) => void (d.catalog[i].name = e.target.value))} />
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Field label="ราคา">
                    <input type="number" className={input} value={c.price} onChange={(e) => update((d) => void (d.catalog[i].price = Number(e.target.value)))} />
                  </Field>
                  <Field label="หน่วย">
                    <input className={input} value={c.unit} onChange={(e) => update((d) => void (d.catalog[i].unit = e.target.value))} />
                  </Field>
                  <Field label="เฉพาะระบบ (kW)">
                    <input type="number" className={input} value={c.kw} onChange={(e) => update((d) => void (d.catalog[i].kw = Number(e.target.value)))} />
                  </Field>
                  <Field label="เฉพาะยี่ห้อ">
                    <select className={input} value={c.brand || ""} onChange={(e) => update((d) => void (d.catalog[i].brand = e.target.value))}>
                      <option value="">ทุกยี่ห้อ</option>
                      {[...new Set(s.packages.map((p) => p.brand).filter(Boolean))].map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={c.perPanel === 1} onChange={(e) => update((d) => void (d.catalog[i].perPanel = e.target.checked ? 1 : 0))} />
                    ตามจำนวนแผง
                  </label>
                  <button onClick={() => window.confirm(`ลบ "${c.name}"?`) && update((d) => void d.catalog.splice(i, 1))} className="text-sm text-brand-red">
                    ลบ
                  </button>
                </div>
              </div>
            ))}
            <button
              onClick={() => update((d) => void d.catalog.push({ id: newId("c", d.catalog), name: "", unit: "ชุด", price: 0, perPanel: 0, kw: 0, brand: "" }))}
              className="w-full rounded-2xl border border-dashed border-gray-300 py-3 text-sm text-brand-navy"
            >
              + เพิ่มอุปกรณ์เสริม
            </button>
          </>
        )}

        {tab === "notes" && (
          <>
            <Card title="หมายเหตุ ระบบ 5 kW ขึ้นไป (ค่าเริ่มต้น)">
              <p className="text-xs text-gray-500">หนึ่งบรรทัด = หนึ่งข้อ · ขึ้นต้นด้วยเว้นวรรค = ข้อย่อย</p>
              <textarea
                rows={22}
                className={`${input} font-mono text-xs leading-relaxed`}
                value={s.notes.join("\n")}
                onChange={(e) => update((d) => void (d.notes = e.target.value.split("\n")))}
              />
            </Card>
            <Card title="หมายเหตุ ระบบ 3–4.99 kW (โครงการโซลาร์ภาคประชาชน)">
              <p className="text-xs text-gray-500">ใบที่เลือกแพ็กเกจ 3–4.99 kW จะใช้ชุดนี้ให้เอง · ปล่อยว่าง = ใช้ชุดด้านบน</p>
              <textarea
                rows={22}
                className={`${input} font-mono text-xs leading-relaxed`}
                value={(s.notesSmall || []).join("\n")}
                onChange={(e) => update((d) => void (d.notesSmall = e.target.value.split("\n")))}
              />
            </Card>
          </>
        )}

        {tab === "branches" && (
          <>
            <Card title="สาขา (รหัส 5 หลัก ใช้ในเลขที่ใบ)">
              {s.branches.map((b, i) => (
                <div key={i} className="flex gap-2">
                  <input className={`${input} w-24`} value={b.code} inputMode="numeric" maxLength={5} onChange={(e) => update((d) => void (d.branches[i].code = e.target.value))} />
                  <input className={input} value={b.name} onChange={(e) => update((d) => void (d.branches[i].name = e.target.value))} />
                  {s.branches.length > 1 && (
                    <button onClick={() => update((d) => void d.branches.splice(i, 1))} className="px-2 text-brand-red" aria-label={`ลบสาขา ${b.name}`}>
                      ×
                    </button>
                  )}
                </div>
              ))}
              <button onClick={() => update((d) => void d.branches.push({ code: "", name: "" }))} className="text-sm text-brand-navy">
                + เพิ่มสาขา
              </button>
            </Card>
            <StaffBranches branches={s.branches} disabled={dirty} />
          </>
        )}
      </div>

      {msg && <p className={`mt-3 text-center text-sm ${msg.ok ? "text-[#4C6B57]" : "text-brand-red"}`}>{msg.text}</p>}

      {tab !== "branches" || dirty ? (
        <div className="fixed inset-x-0 bottom-16 z-20 mx-auto max-w-md px-4 md:bottom-4 md:left-56 md:max-w-3xl">
          <button
            onClick={save}
            disabled={!dirty || saving}
            className="w-full rounded-2xl bg-brand-navy py-3 text-sm font-semibold text-white shadow-lg disabled:bg-gray-300 disabled:shadow-none"
          >
            {saving ? "กำลังบันทึก..." : dirty ? "บันทึกการตั้งค่า" : "บันทึกแล้ว"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

// สาขาของพนักงาน — เซลออกใบได้เฉพาะสาขาตัวเอง (บันทึกทันทีที่เลือก)
function StaffBranches({ branches, disabled }: { branches: { code: string; name: string }[]; disabled: boolean }) {
  const [rows, setRows] = useState<StaffRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api
      .get<{ ok: true; staff: StaffRow[] }>("/quotes/staff-branches")
      .then((d) => setRows(d.staff))
      .catch(() => setRows([]));
  }, []);

  async function setBranch(id: number, branch: string) {
    setErr(null);
    try {
      await api.put(`/quotes/staff-branches/${id}`, { branch: branch || null });
      setRows((prev) => prev!.map((r) => (r.id === id ? { ...r, quote_branch: branch || null } : r)));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
    }
  }

  const relevant = (rows ?? []).filter((r) => ["admin", "assistant", "sales"].includes(r.role) || r.is_owner);
  return (
    <Card title="สาขาของพนักงาน">
      <p className="text-xs text-gray-500">เซลต้องมีสาขาถึงจะออกใบได้ · แอดมินเลือกสาขาเองตอนสร้างใบ</p>
      {disabled && <p className="text-xs text-amber-700">บันทึกรายการสาขาด้านบนก่อน แล้วค่อยเลือกสาขาให้พนักงาน</p>}
      {rows === null && <p className="text-sm text-gray-400">กำลังโหลด...</p>}
      {relevant.map((r) => (
        <div key={r.id} className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-sm text-gray-900">{r.name}</div>
            <div className="text-xs text-gray-400">{staffRoleLabel(r)}</div>
          </div>
          <select className={`${input} w-40`} disabled={disabled} value={r.quote_branch ?? ""} onChange={(e) => setBranch(r.id, e.target.value)}>
            <option value="">— ไม่ระบุ —</option>
            {branches.map((b) => (
              <option key={b.code} value={b.code}>
                {b.code} {b.name}
              </option>
            ))}
          </select>
        </div>
      ))}
      {err && <p className="text-sm text-brand-red">{err}</p>}
    </Card>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2 rounded-2xl border border-gray-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-gray-500">{label}</span>
      {children}
    </label>
  );
}
