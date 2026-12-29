// หน้ากระดาษ "แบบฟอร์มรายงานการสำรวจ" ภาคผนวก ข — เปิดหน้าต่างพิมพ์ แล้วบันทึกเป็น PDF ได้
import { SLOTS, photoUrl, type SiteJob, type SiteSettings } from "./siteSurvey";

type Company = { name?: string; address?: string; phone?: string };

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const thaiLongDate = (iso?: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? `${Number(m[3])} ${TH_MONTHS[Number(m[2]) - 1]} ${Number(m[1]) + 543}` : "";
};

const CSS = `
@page{size:A4;margin:12mm 13mm 14mm}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:"Noto Sans Thai",Tahoma,sans-serif;font-size:10pt;color:#111;line-height:1.55;margin:0}
h1{font-size:13pt;text-align:center;margin:0}
.sub{text-align:center;font-size:9.5pt;margin:2px 0 8px}
.top{display:flex;justify-content:space-between;font-size:8.5pt;color:#555;border-bottom:1px solid #999;padding-bottom:4px;margin-bottom:8px}
h2{font-size:10.5pt;margin:10px 0 4px;background:#eef1f5;padding:3px 6px}
h3{font-size:10pt;margin:6px 0 2px}
.row{margin:2px 0 2px 10px}
.fill{border-bottom:1px dotted #333;padding:0 6px;color:#0b3a8a;font-weight:600}
.ck{margin-right:12px;white-space:nowrap}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px 10px}
figure{margin:0;break-inside:avoid}
figure img,.empty{width:100%;aspect-ratio:4/3;object-fit:cover;border:1px solid #888;display:block}
.empty{display:flex;align-items:center;justify-content:center;color:#999;font-size:9pt;background:#fafafa}
figcaption{text-align:center;font-size:8.5pt;margin-top:2px}
.pb{break-before:page}
.sig{display:flex;justify-content:space-around;margin-top:18px;text-align:center;font-size:9.5pt;break-inside:avoid}
.sig .line{width:220px;height:60px;border-bottom:1px dotted #333;margin:0 auto 2px;display:flex;align-items:flex-end;justify-content:center}
.sig img{max-height:58px;max-width:220px}
`;

export function siteSurveyHtml(job: SiteJob, settings: SiteSettings, company: Company) {
  const d = job.data;
  const f = (v?: string, w = 60) => `<span class="fill" style="min-width:${w}px;display:inline-block">${esc(v || "")}</span>`;
  const ck = (on: boolean, t: string) => `<span class="ck">${on ? "☑" : "☐"} ${esc(t)}</span>`;
  const yn = (k: string) => ck(d[k] === "yes", "มี") + ck(d[k] === "no", "ไม่มี");
  const utility = d.utility || settings.utility;
  const old = d.existingSolar === "yes";
  const shapes = ["หน้าจั่ว", "ปั้นหยา", "เพิงหมาแหงน", "หลังคาโค้ง", "ทรงโมเดิร์น/แบน", "ผีเสื้อ"];
  const fig = (slotKey: string, i: number, label: string) => {
    const p = job.photos[slotKey]?.[i];
    return `<figure>${p ? `<img src="${esc(location.origin + photoUrl(p))}">` : `<div class="empty">ไม่มีรูป</div>`}<figcaption>${esc(label)}</figcaption></figure>`;
  };
  const figs = (keys: string[]) =>
    keys
      .map((k) => {
        const s = SLOTS.find((x) => x.key === k)!;
        return Array.from({ length: s.count }, (_, i) => fig(k, i, s.label)).join("");
      })
      .join("");
  const sigBox = (role: "owner" | "engineer", fallbackName: string, title: string) => {
    const s = job.sig[role];
    return `<div><div class="line">${s ? `<img src="${s.img}">` : ""}</div>(${esc(s?.name || fallbackName || "………………………………")})${
      role === "engineer" && s?.license ? `<br>เลขทะเบียน ${esc(s.license)}` : ""
    }<br>${title}</div>`;
  };

  const body = `
<div class="top"><span>ภาคผนวก ข · คู่มือโครงการโซลาร์ภาคประชาชน</span><span>เลขที่งาน SV-${String(job.id).padStart(4, "0")}</span></div>
<h1>แบบฟอร์มรายงานการสำรวจ</h1>
<div class="sub">การติดตั้งระบบผลิตไฟฟ้าจากพลังงานแสงอาทิตย์บนหลังคา (Solar Rooftop), บนพื้น (Ground-Mounted) และ ติดตั้งบนแหล่งน้ำ (Floating Solar)<br>สำรวจวันที่ ${f(thaiLongDate(d.surveyDate), 140)}</div>
<h2>1. ข้อมูลทั่วไป</h2>
<h3>■ ลูกค้า</h3>
<div class="row">ชื่อ – นามสกุล/สถานที่ ผู้ขอติดตั้งฯ ${f(d.customerName, 180)} โทรศัพท์ ${f(d.phone, 100)}</div>
<div class="row">ที่อยู่ ${f(d.address, 400)}</div>
<div class="row">พิกัด GPS ${f(d.gps, 160)} &nbsp; เลขที่มิเตอร์ของการไฟฟ้า ${f(d.meterNo, 100)}</div>
<h3>■ ผู้เข้าสำรวจ</h3>
<div class="row">ดำเนินการโดยผู้รับจ้าง (Vendor List) ${ck(utility === "mea", "กฟน.")}${ck(utility === "pea", "กฟภ.")} เลขที่ ${f(settings.vendorNo, 100)}</div>
<div class="row">บริษัท/ชื่อ ${f(company.name, 260)} โทรศัพท์ ${f(company.phone, 100)}</div>
<div class="row">ที่อยู่ ${f(company.address, 400)}</div>
<h2>2. การสำรวจพื้นที่หน้างานจริง</h2>
<div class="row"><b>2.1 รูปแบบการติดตั้ง</b> ${ck(d.installType === "rooftop", "บนหลังคา (Solar Rooftop)")}${ck(d.installType === "ground", "บนพื้น (Ground-Mounted)")}${ck(d.installType === "floating", "บนแหล่งน้ำ (Floating Solar)")}</div>
<div class="row"><b>2.2 พื้นที่ติดตั้ง</b> โดยประมาณ ${f(d.area)} ตร.ม.</div>
<div class="row"><b>2.3 ระบบ Solar เดิม</b> ${yn("existingSolar")}</div>
<div class="row">กรณีมีระบบ Solar เดิม: รูปแบบโครงการ ${ck(old && d.oldType === "epc", "EPC")}${ck(old && d.oldType === "other", "อื่น ๆ")}${f(old && d.oldType === "other" ? d.oldTypeOther : "", 80)} &nbsp; ขนาดติดตั้ง ${f(old ? d.oldKwp : "", 50)} kWp &nbsp; จุดติดตั้ง ${f(old ? d.oldPos : "", 140)}</div>
<div class="row"><b>2.4 กรณีติดตั้งบนหลังคา</b></div>
<div class="row">อายุหลังคา ${f(d.roofAge, 40)} ปี &nbsp; พื้นที่หลังคาจริง ${f(d.roofArea, 50)} ตร.ม. &nbsp; หลังคาหันทิศทางไหน ${f(d.roofDir, 80)} &nbsp; ความสูงอาคาร ${f(d.floors, 40)} ชั้น</div>
<div class="row">ช่องแสง ${yn("skylight")} &nbsp; ลูกหมุน ${yn("ventilator")} &nbsp; ระบบล่อฟ้า ${yn("lightning")} &nbsp; ลอนหลังคา ${ck(d.roofSeam === "lfeet", "L-Feet")}${ck(d.roofSeam === "klip", "KlipLock")}</div>
<div class="row">รูปทรงหลังคา ${shapes.map((s) => ck(d.roofShape === s, s)).join("")}${ck(d.roofShape === "other", "อื่นๆ")}${d.roofShape === "other" ? f(d.roofShapeOther, 80) : ""}</div>
<h2>3. สรุปปริมาณการติดตั้ง</h2>
<div class="row">ชนิด/รุ่นของแผง Solar ${ck(d.panelType === "n", "N-Type")}${ck(d.panelType === "p", "P-Type")} &nbsp; จำนวนแผง ${f(d.panelCount, 40)} แผ่น &nbsp; รวมขนาดติดตั้ง ${f(d.kwp, 50)} kWp</div>
<div class="row">อินเวอร์เตอร์ ขนาด ${f(d.invKw, 40)} kW จำนวน ${f(d.invCount, 30)} เครื่อง</div>
<div class="row">ระบบน้ำ (Water Cleaning) ตำแหน่ง ${f(d.waterPos, 140)} ความยาว ${f(d.waterLen, 40)} เมตร</div>
<div class="row">ระบบกันย้อน (Zero Export) ตำแหน่ง ${f(d.zeroPos, 140)} ประเภท ${f(d.zeroType, 120)}</div>
<div class="row">จุดเชื่อมต่อ (Injection) ตำแหน่ง ${f(d.injPos, 140)} ขนาดพิกัด ${f(d.injAt, 40)} AT</div>
<div class="row">สาย DC ความยาว ${f(d.dcLen, 40)} เมตร ขนาด ${f(d.dcSize, 40)} ตร.มม. &nbsp; สาย AC ความยาว ${f(d.acLen, 40)} เมตร ขนาด ${f(d.acSize, 40)} ตร.มม.</div>
<div class="row">สายสื่อสาร ความยาว ${f(d.commLen, 40)} เมตร ขนาด ${f(d.commSize, 40)} ตร.มม.</div>
<div class="row">ข้อมูลอื่น ๆ เพิ่มเติม ${f(d.notes, 400)}</div>
<h2 class="pb">4. รูปถ่ายสถานที่ติดตั้ง (รูปถ่ายแนวนอน มี Time Stamp)</h2>
<div class="grid">${figs(["inv", "box", "exl", "roof"])}</div>
<div class="grid" style="margin-top:8px">${figs(["layoutPanel", "layoutMdb"])}</div>
<div class="grid" style="margin-top:8px">${figs(["frame", "dc", "ac", "ladder", "water", "meter"])}</div>
<div class="sig">${sigBox("owner", d.customerName || "", "ผู้รับทราบ: ผู้ว่าจ้าง/เจ้าของ/ผู้แทน")}${sigBox("engineer", "", "ผู้สำรวจ: วิศวกรผู้ตรวจสอบ")}</div>`;
  return body;
}

export function printSiteSurvey(job: SiteJob, settings: SiteSettings, company: Company) {
  const w = window.open("", "_blank");
  if (!w) return false;
  const fontLink = document.querySelector('link[href*="Noto+Sans+Thai"]') as HTMLLinkElement | null;
  w.document.write(
    `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>รายงานสำรวจ SV-${String(job.id).padStart(4, "0")} ${esc(job.data.customerName || "")}</title>` +
      (fontLink ? `<link rel="stylesheet" href="${esc(fontLink.href)}">` : "") +
      `<style>${CSS}</style></head><body>${siteSurveyHtml(job, settings, company)}` +
      `<script>Promise.all([document.fonts?document.fonts.ready:0].concat([].slice.call(document.images).map(function(i){return i.complete?0:new Promise(function(r){i.onload=i.onerror=r})}))).then(function(){setTimeout(function(){window.print()},300)})<\/script></body></html>`
  );
  w.document.close();
  return true;
}
