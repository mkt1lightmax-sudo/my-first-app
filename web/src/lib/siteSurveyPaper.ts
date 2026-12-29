// ใบพิมพ์ "แบบฟอร์มรายงานการสำรวจ" ภาคผนวก ข — ใช้หน้าจริงของฟอร์มเป็นพื้น (public/forms/appendix-b-1..4.png) แล้วเติมข้อมูล/รูปลงช่อง
// พิกัดทุกตัวเป็นพิกเซลบนหน้า A4 300 dpi (2480 x 3508)
import { photoUrl, type SiteJob, type SiteSettings } from "./siteSurvey";

type Company = { name?: string; address?: string; phone?: string };

const W = 2480;
const H = 3508;
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const thaiLongDate = (iso?: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? `${Number(m[3])} ${TH_MONTHS[Number(m[2]) - 1]} ${Number(m[1]) + 543}` : iso || "";
};

export const ROOF_SHAPES = ["หน้าจั่ว", "ปั้นหยา", "เพิงหมาแหงน", "หลังคาโค้ง", "ทรงโมเดิร์น/แบน", "ผีเสื้อ"]; // เรียงตามรูปในฟอร์ม

// ช่องรูป: [ช่อง, รูปที่, ซ้าย, บน, ขวา, ล่าง]
type Cell = [string, number, number, number, number, number];
const pair = (a: string, ai: number, b: string, bi: number, top: number, bottom: number): Cell[] => [
  [a, ai, 223, top, 1218, bottom],
  [b, bi, 1222, top, 2217, bottom],
];
const PAGE3: Cell[] = [
  ...pair("inv", 0, "inv", 1, 503, 998),
  ...pair("box", 0, "box", 1, 1059, 1555),
  ...pair("exl", 0, "exl", 1, 1634, 2127),
  ...pair("roof", 0, "roof", 1, 2191, 2614),
  ["layoutPanel", 0, 223, 2690, 2217, 3255],
];
const PAGE4: Cell[] = [
  ...pair("layoutMdb", 0, "layoutMdb", 1, 374, 798),
  ...pair("frame", 0, "frame", 1, 859, 1355),
  ...pair("dc", 0, "ac", 0, 1431, 1854),
  ...pair("ladder", 0, "water", 0, 1930, 2354),
  ["meter", 0, 223, 2418, 2217, 2910],
];

const SIZE = 58.3; // 14 pt เท่าของเดิม

// ข้อความ 1 ช่อง — ยาวเกินช่องจะย่อให้พอดีตอนพิมพ์ (data-w)
const txt = (v: string | undefined, x: number, y: number, w: number, size: number, center = false) =>
  v?.trim() ? `<text x="${center ? x + w / 2 : x}" y="${y}" font-size="${size}" data-w="${w}"${center ? ' text-anchor="middle"' : ""}>${esc(v.trim())}</text>` : "";
// ช่องในส่วนที่ 1: พื้นมีเส้นประอยู่แล้ว (y = เส้นประ)
const line = (v: string | undefined, y: number, x0: number, x1: number, size = SIZE) => txt(v, x0 + 26, y - 2, x1 - x0 - 34, size);
// ช่องจุดไข่ปลา "......" (y = จุด): เปลี่ยนเป็นเส้นประแล้วพิมพ์บนเส้น แบบเดียวกับส่วนที่ 1 / ไม่ได้กรอก = คงจุดไว้
const dots = (v: string | undefined, y: number, x0: number, x1: number) =>
  v?.trim()
    ? `<rect x="${x0 - 3}" y="${y - 9}" width="${x1 - x0 + 6}" height="12" fill="#fff"/><line x1="${x0}" x2="${x1}" y1="${y + 6}" y2="${y + 6}" stroke="#000" stroke-width="3" stroke-dasharray="3 4"/>${txt(v, x0 + 14, y - 1, x1 - x0 - 22, SIZE)}`
    : "";
const check = (x: number, y: number) => `<path d="M${x - 19} ${y - 4}L${x - 7} ${y + 9}L${x + 19} ${y - 18}" fill="none" stroke="#000" stroke-width="8"/>`;
// ติ๊กใน "[ ]" (x,y = กลางวงเล็บ): เลื่อน "[" ไปทางซ้ายให้มีที่ว่าง เครื่องหมายถูกจะได้ไม่ทับวงเล็บ
const tick = (on: boolean, x: number, y: number) =>
  on ? `<rect x="${x - 17}" y="${y - 19}" width="21" height="38" fill="#fff"/><path d="M${x - 32} ${y - 15}h-7v31h7" fill="none" stroke="#000" stroke-width="3"/>${check(x - 14, y)}` : "";

export function siteSurveyHtml(job: SiteJob, settings: SiteSettings, company: Company) {
  const d = job.data;
  const o = location.origin;
  const utility = d.utility || settings.utility;
  const old = d.existingSolar === "yes";
  const yn = (k: string, y: number, yes = 778, no = 946) => tick(d[k] === "yes", yes, y) + tick(d[k] === "no", no, y);

  const page = (n: number, svg: string, cells: Cell[] = []) =>
    `<div class="p"><img class="bg" src="${o}/forms/appendix-b-${n}.png">${cells
      .map(([k, i, l, t, r, b]) => {
        const p = job.photos[k]?.[i];
        const pc = (v: number, of: number) => `${((v / of) * 100).toFixed(3)}%`;
        return p ? `<img class="ph" src="${esc(o + photoUrl(p))}" style="left:${pc(l + 6, W)};top:${pc(t + 6, H)};width:${pc(r - l - 12, W)};height:${pc(b - t - 12, H)}">` : "";
      })
      .join("")}<svg viewBox="0 0 ${W} ${H}">${svg}</svg></div>`;

  const p1 =
    line(thaiLongDate(d.surveyDate), 588, 360, 937, 54.2) +
    line(d.customerName, 838, 760, 1569) +
    line(d.phone, 838, 1705, 2206) +
    line(d.address, 907, 291, 2206) +
    line(d.gps, 976, 371, 1015) +
    line(d.meterNo, 1045, 607, 1146) +
    tick(utility === "mea", 852, 1180) +
    (utility === "pea" ? check(1052, 1175) : "") +
    line(settings.vendorNo, 1194, 1316, 1654) +
    line(company.name, 1263, 375, 1487) +
    line(company.phone, 1263, 1622, 2206) +
    line(company.address, 1332, 291, 2206) +
    tick(d.installType === "rooftop", 287, 1729) +
    tick(d.installType === "ground", 287, 1789) +
    tick(d.installType === "floating", 287, 1850) +
    dots(d.area, 1986, 612, 958) +
    yn("existingSolar", 2101, 287, 456) +
    tick(old && d.oldType === "epc", 778, 2222) +
    tick(old && d.oldType === "other", 985, 2222) +
    dots(old && d.oldType === "other" ? d.oldTypeOther : "", 2232, 1082, 1372) +
    dots(old ? d.oldKwp : "", 2291, 656, 971) +
    dots(old ? d.oldPos : "", 2351, 631, 1261) +
    dots(d.roofAge, 2477, 430, 774) +
    dots(d.roofArea, 2537, 490, 832) +
    dots(d.roofDir, 2597, 566, 1053) +
    dots(d.floors, 2656, 478, 820) +
    yn("skylight", 2781) +
    yn("ventilator", 2843) +
    yn("lightning", 2905) +
    tick(d.roofSeam === "lfeet", 778, 2969) +
    tick(d.roofSeam === "klip", 946, 2969);

  const shapeY = [519, 765, 1010, 1273, 1506, 1799];
  const other = d.roofShape === "other";
  const p2 =
    ROOF_SHAPES.map((s, i) => tick(d.roofShape === s, 662, shapeY[i])).join("") +
    tick(other, 662, 2044) +
    (other && d.roofShapeOther ? `<line x1="1060" x2="2000" y1="2068" y2="2068" stroke="#000" stroke-width="3" stroke-dasharray="3 4"/>${txt(d.roofShapeOther, 1074, 2061, 910, SIZE)}` : "") +
    tick(d.panelType === "n", 664, 2428) +
    tick(d.panelType === "p", 895, 2428) +
    dots(d.panelCount, 2510, 420, 690) +
    dots(d.kwp, 2580, 476, 742) +
    dots(d.invKw, 2651, 528, 802) +
    dots(d.invCount, 2651, 981, 1262) +
    dots(d.waterPos, 2721, 768, 1086) +
    dots(d.waterLen, 2721, 1259, 1527) +
    dots(d.zeroPos, 2791, 770, 1060) +
    dots(d.zeroType, 2791, 1216, 1514) +
    dots(d.injPos, 2861, 690, 976) +
    dots(d.injAt, 2861, 1161, 1454) +
    dots(d.dcLen, 2931, 856, 1125) +
    dots(d.dcSize, 2931, 1325, 1618) +
    dots(d.acLen, 3002, 863, 1125) +
    dots(d.acSize, 3002, 1325, 1618) +
    dots(d.commLen, 3072, 927, 1246) +
    dots(d.commSize, 3072, 1445, 1738) +
    dots(d.notes?.replace(/\s+/g, " "), 3142, 536, 2168);

  const sign = (role: "owner" | "engineer", x0: number, nx: number) => {
    const s = job.sig[role];
    const name = s?.name || (role === "owner" ? d.customerName : "");
    return (
      (s ? `<image href="${s.img}" x="${x0 - 20}" y="3085" width="404" height="140" preserveAspectRatio="xMidYMax meet"/>` : "") +
      (name ? `<rect x="${nx - 1}" y="3266" width="364" height="14" fill="#fff"/>${txt(name, nx + 4, 3272, 354, SIZE, true)}` : "")
    );
  };
  return page(1, p1) + page(2, p2) + page(3, "", PAGE3) + page(4, sign("owner", 406, 530) + sign("engineer", 1463, 1554), PAGE4);
}

// หน้ากระดาษ: ขนาดอิงความกว้าง — มือถือบางเครื่องใส่ขอบกระดาษเอง ก็ยังได้ 4 หน้าพอดี
const CSS = `
@page{size:A4;margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{margin:0;background:#fff}
.p{position:relative;width:100%;aspect-ratio:2480/3500;overflow:hidden;break-inside:avoid;break-after:page}
.p:last-of-type{break-after:auto}
.bg,svg{position:absolute;left:0;top:0;width:100%;height:auto;display:block}
.ph{position:absolute;object-fit:contain}
text{font-family:"THSarabunPSK";fill:#000}
@media screen{html{background:#888}.p{max-width:900px;margin:0 auto 12px;background:#fff}}
`;

// รอฟอนต์ + รูปครบ → ย่อข้อความที่ยาวเกินช่อง → เปิดหน้าพิมพ์
const READY = `Promise.all([document.fonts.load('60px THSarabunPSK','กA').catch(function(){})].concat([].slice.call(document.images).map(function(i){return i.complete?0:new Promise(function(r){i.onload=i.onerror=r})}))).then(function(){
[].slice.call(document.querySelectorAll('text[data-w]')).forEach(function(t){var w=t.getComputedTextLength(),m=+t.getAttribute('data-w');if(w>m)t.setAttribute('font-size',(+t.getAttribute('font-size')*m/w).toFixed(1))});
document.body.dataset.ready='1';setTimeout(function(){window.print()},300)})`;

export function printSiteSurvey(job: SiteJob, settings: SiteSettings, company: Company) {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.write(
    `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ภาคผนวก ข SV-${String(job.id).padStart(4, "0")} ${esc(job.data.customerName || "")}</title>` +
      `<style>@font-face{font-family:"THSarabunPSK";src:url("${location.origin}/fonts/THSarabunPSK.ttf")}${CSS}</style></head><body>${siteSurveyHtml(job, settings, company)}` +
      `<script>${READY}</script></body></html>`
  );
  w.document.close();
  return true;
}
