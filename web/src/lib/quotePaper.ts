// หน้าใบเสนอราคา A4 — หน้าตาเดียวกับ PDF ของเว็บเดิม (quote.lightmaxsolar.com)
// ใช้ HTML ชุดเดียวกันทั้ง: แสดงบนจอ, ดาวน์โหลด PDF, พิมพ์
import { computeTotals, type Line, type QuoteData } from "./quotes";

export type PaperImages = { logo: string | null; stamp: string | null };
export type QuoteSig = { img: string; by: string; at: string };
type Sigs = { issuer?: QuoteSig; approver?: QuoteSig };

export const PAPER_CSS = `
.qp,.qp *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
.qp{--p-ink:#141B2D;--p-muted:#5B6579;--p-navy:#1B2A4A;--p-orange:#F7941D;--p-tint:#EEF1F7;--p-sect:#EDEFF3;--p-line:#D5DAE4;
  width:794px;background:#fff;color:var(--p-ink);font-family:"Noto Sans Thai",system-ui,sans-serif;font-size:11.5px;line-height:1.4;padding:32px 28px 28px;color-scheme:light;text-align:left}
.qp *{box-sizing:border-box}
.qp .p-head{display:flex;justify-content:space-between;gap:20px;align-items:flex-start}
.qp .p-co{min-width:0;font-size:11px;color:var(--p-muted)}
.qp .p-logo{display:block;height:59px;width:auto;margin:-2px 0 6px -3px}
.qp .p-coname{font-weight:600;color:var(--p-navy);font-size:14px}
.qp .p-title{text-align:right;flex:none}
.qp .p-title h1{margin:0;font-size:30px;line-height:1.1;color:var(--p-navy);font-weight:600}
.qp .p-title div{font-size:11px;letter-spacing:.2em;color:var(--p-orange);font-weight:600;margin-top:4px}
.qp .p-rule{height:3px;background:#DADDE3;margin:12px 0 14px}
.qp .p-info{display:grid;grid-template-columns:minmax(0,1fr) 270px;gap:18px;margin-bottom:16px}
.qp dl{margin:0;display:grid;grid-template-columns:88px minmax(0,1fr);gap:5px 8px;align-items:start;align-content:start}
.qp dt{font-weight:600;color:var(--p-navy)}
.qp dd{margin:0;min-width:0;white-space:pre-line;overflow-wrap:anywhere}
.qp .p-meta{background:var(--p-tint);padding:10px 12px;border-radius:4px;align-self:start}
.qp .p-meta dl{grid-template-columns:100px minmax(0,1fr)}
.qp .lh,.qp .ln{display:grid;grid-template-columns:22px minmax(0,1fr) 38px 40px 84px 70px 74px 88px;gap:0 4px;align-items:start}
.qp .lh{background:var(--p-navy);color:#fff;font-weight:600;padding:7px 8px;border-radius:3px 3px 0 0;align-items:center}
.qp .r{text-align:right}.qp .c{text-align:center}
.qp .sec{background:var(--p-sect);color:var(--p-navy);font-weight:600;padding:5px 8px}
.qp .ln{padding:6px 8px;border-bottom:1px solid var(--p-line)}
.qp .ln .d{white-space:pre-line;overflow-wrap:anywhere}
.qp .ln .n{text-align:center;color:var(--p-muted)}
.qp .ln .t{text-align:right;font-variant-numeric:tabular-nums;font-weight:600}
.qp .ln.off{color:var(--p-muted)}
.qp .sub{display:flex;justify-content:flex-end;gap:14px;padding:6px 8px;font-weight:600;border-bottom:2px solid var(--p-navy)}
.qp .sub span:last-child{min-width:96px;text-align:right;font-variant-numeric:tabular-nums}
.qp .p-foot{display:grid;grid-template-columns:minmax(0,1fr) 330px;gap:20px;margin-top:16px;align-items:start}
.qp .p-pay{background:var(--p-tint);padding:10px 12px;border-radius:4px}
.qp h3{margin:0 0 6px;font-size:12px;color:var(--p-navy);font-weight:600}
.qp .p-pay dl{grid-template-columns:80px minmax(0,1fr);gap:4px 8px}
.qp .p-pay dt{color:inherit}
.qp .sum{display:grid;grid-template-columns:minmax(0,1fr) 78px 104px}
.qp .sum>*{padding:4px 8px;border-bottom:1px solid var(--p-line);display:flex;align-items:center;min-height:30px}
.qp .sum .a{justify-content:flex-end;font-variant-numeric:tabular-nums}
.qp .sum .pc{justify-content:center;color:var(--p-muted)}
.qp .sum b{font-weight:600}
.qp .sum .full{grid-column:1/-1}
.qp .sum .mode{grid-column:1/-1;justify-content:space-between}
.qp .sum>.inst{grid-column:1/-1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:0;align-items:stretch}
.qp .inst .ic{padding:5px 8px;border-right:1px solid var(--p-line);display:flex;flex-direction:column;gap:1px}
.qp .inst .ic:last-child{border-right:0}
.qp .free{color:#c8102e}
.qp .fv{color:var(--p-muted);font-weight:400}
.qp .inst .il{font-weight:600;color:var(--p-navy)}
.qp .inst .id{font-size:10px;color:var(--p-muted)}
.qp .inst .ia{text-align:right;font-variant-numeric:tabular-nums;margin-top:auto;padding-top:2px}
.qp .sum>.inote{grid-column:1/-1;font-size:10px;color:var(--p-muted);padding:3px 8px;min-height:0}
.qp .sum .tot{grid-column:1/-1;justify-content:space-between;gap:10px;background:var(--p-navy);color:#fff;border:0;border-radius:3px;padding:8px;font-weight:600;font-size:12px}
.qp .sum .tot b{font-size:17px;font-variant-numeric:tabular-nums}
.qp .sum-l{margin-top:10px}
.qp .sum .words{grid-column:1/-1;font-style:italic;color:var(--p-navy);font-size:11px;border:0;padding:6px 8px 8px}
.qp .p-notes{margin-top:16px;border-top:1px solid var(--p-line);padding-top:10px;font-size:10.5px}
.qp .p-notes p{margin:5px 0 3px}
.qp .p-notes h3+p{margin-top:0}
.qp .p-notes p.ind{padding-left:28px;margin:0 0 2px}
.qp .p-notes p.ind.b{text-indent:-9px}
.qp .p-sign{display:grid;grid-template-columns:1.15fr 1.15fr .85fr 1.15fr;gap:10px;margin-top:22px;text-align:center;font-size:10.5px;break-inside:avoid}
.qp .p-sign .t{font-weight:600;color:var(--p-navy)}
.qp .p-sign .sp{height:44px;border-bottom:1px dotted #8A93A6;margin:0 14px 4px}
.qp .p-sign .sp img{display:block;height:100%;max-width:100%;margin:0 auto;object-fit:contain}
.qp .p-sign .stamp{height:62px;border:1px dashed #8A93A6;border-radius:6px;margin:0 4px 4px}
.qp .p-sign .stamp img{display:block;width:100%;height:100%;object-fit:contain;padding:8px 10px}
`;

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
const fmt = (n: number) => (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtZ = (n: number) => (Number(n) === 0 ? "-" : fmt(n));
const qtyFmt = (n: number) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
export const dmy = (iso?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "-";
};
const amount = (l: Line) => Math.round(((Number(l.qty) || 0) * (Number(l.price) || 0) - (Number(l.disc) || 0)) * 100) / 100;

function lineRow(l: Line, i: number, isOpt: boolean) {
  if (!l.desc && !Number(l.price) && !Number(l.disc)) return "";
  const free = isOpt && Number(l.inc) === 2;
  const off = isOpt && !free && Number(l.inc) !== 1;
  return (
    `<div class="ln${off ? " off" : ""}"><div class="n">${i + 1}</div><div class="d">${esc(l.desc)}</div>` +
    `<div class="r">${qtyFmt(l.qty)}</div><div class="c">${esc(l.unit)}</div><div class="r">${fmtZ(l.price)}</div>` +
    `<div class="r">${fmtZ(l.disc)}</div><div class="c">${free ? '<b class="free">ฟรี</b>' : isOpt ? (off ? "ไม่รวม" : "รวมในยอด") : ""}</div>` +
    `<div class="t">${free ? `<s class="fv">${fmtZ(amount(l))}</s>` : fmtZ(amount(l))}</div></div>`
  );
}

export function paperHtml(q: QuoteData & { sig?: Sigs }, docNo: string | null, images: PaperImages) {
  const c = computeTotals(q);
  const co = q.company || { name: "", taxId: "", address: "", phone: "", line: "", email: "", web: "" };
  const bk = q.bank || { name: "", account: "", number: "" };
  const meta = (label: string, html: string) => `<dt>${label}</dt><dd>${html}</dd>`;
  const cu = q.customer;
  const cust =
    meta("ลูกค้า :", esc(cu.name)) +
    meta("ที่อยู่ :", esc(cu.address) || "-") +
    meta("โทร :", esc(cu.phone)) +
    (cu.email ? meta("อีเมล :", esc(cu.email)) : "") +
    (cu.taxId ? meta("เลขผู้เสียภาษี :", esc(cu.taxId)) : "") +
    (cu.project ? meta("โครงการ :", esc(cu.project)) : "") +
    (cu.sales ? meta("พนักงานขาย :", esc(cu.sales)) : "");
  const until = q.validUntil || "";
  const mt =
    meta("เลขที่เอกสาร :", docNo ? `<b>${esc(docNo)}</b>` : "(ฉบับร่าง)") +
    meta("วันที่ออก :", dmy(q.issueDate)) +
    meta("ยืนราคา (วัน) :", esc(q.validDays)) +
    meta("ใช้ได้ถึง :", dmy(until)) +
    meta("ประเภทงาน :", esc(q.workType || "On-Grid")) +
    meta("สาขา :", esc(q.branch?.code ? `${q.branch.code} ${q.branch.name || ""}` : "-")) +
    (cu.regNo ? meta("เลขที่ลงทะเบียน :", esc(cu.regNo)) : "");

  let lines =
    '<div class="lh"><div class="c">ลำดับ</div><div>รายละเอียด</div><div class="r">จำนวน</div><div class="c">หน่วย</div><div class="r">ราคา/หน่วย</div><div class="r">ส่วนลด (บาท)</div><div class="c">สถานะ</div><div class="r">มูลค่าก่อนภาษี</div></div>';
  lines += '<div class="sec">แพ็กเกจหลัก</div>' + q.main.map((l, i) => lineRow(l, i, false)).join("");
  lines += `<div class="sub"><span>รวมแพ็กเกจหลัก</span><span>${fmtZ(c.subMain)}</span></div>`;
  if (q.opts.some((l) => l.desc || Number(l.price))) {
    lines += '<div class="sec">อุปกรณ์และบริการเสริม</div>' + q.opts.map((l, i) => lineRow(l, i, true)).join("");
    lines += `<div class="sub"><span>รวมอุปกรณ์และบริการเสริมที่เลือก</span><span>${fmtZ(c.subOpt)}</span></div>`;
  }

  const hasBank = bk.name || bk.account || bk.number;
  const pay = hasBank
    ? `<div class="p-pay"><h3>ช่องทางชำระเงิน</h3><dl><dt>ธนาคาร :</dt><dd>${esc(bk.name || "-")}</dd><dt>ชื่อบัญชี :</dt><dd>${esc(bk.account || "-")}</dd><dt>เลขที่บัญชี :</dt><dd><b>${esc(bk.number || "-")}</b></dd></dl></div>`
    : "<div></div>";
  const loan = q.payMode === "loan";
  const payRows =
    `<div class="mode"><span>วิธีชำระเงิน</span><b>${loan ? `กู้ธนาคาร${q.loanBankLabel ? ` (${esc(q.loanBankLabel)})` : ""}` : "เงินสด"}</b></div>` +
    (loan
      ? `<div class="full">${esc(q.loanText || "ชำระโดยสินเชื่อธนาคาร ตามเงื่อนไขของธนาคารผู้อนุมัติ")}</div>`
      : c.installments[0]?.head
        ? `<div class="inst" style="grid-template-columns:repeat(${c.installments.length},minmax(0,1fr))">` +
          c.installments
            .map((it) => `<div class="ic"><div class="il">${esc(it.head)}</div><div class="id">${esc(it.sub || "")}</div><div class="ia">${fmt(it.amount)}</div></div>`)
            .join("") +
          "</div>" +
          c.installments
            .filter((it) => it.note)
            .map((it) => `<div class="inote">${esc(it.note)}</div>`)
            .join("")
        : '<div class="inst">' +
        (
          [
            ["1", "ตกลงใช้บริการ", 30],
            ["2", "เข้าติดตั้ง", 30],
            ["3", "ติดตั้งเสร็จ", 40],
          ] as const
        )
          .map(
            (s, i) =>
              `<div class="ic"><div class="il">งวดที่ ${s[0]}</div><div class="id">${s[1]} ${s[2]}%</div><div class="ia">${fmt(c.installments[i]?.amount ?? 0)}</div></div>`
          )
          .join("") +
        "</div>");
  const showB = Number(q.billDisc) > 0;
  const sum =
    '<div class="sum">' +
    `<div>รวมแพ็กเกจหลัก</div><div></div><div class="a">${fmtZ(c.subMain)}</div>` +
    (q.opts.length ? `<div>รวมอุปกรณ์เสริม</div><div></div><div class="a">${fmtZ(c.subOpt)}</div>` : "") +
    `<div><b>รวมเป็นเงิน</b></div><div></div><div class="a"><b>${fmtZ(c.gross)}</b></div>` +
    (showB
      ? `<div>ส่วนลดท้ายบิล (บาท)</div><div></div><div class="a">${fmtZ(q.billDisc)}</div><div>ยอดหลังหักส่วนลด</div><div></div><div class="a">${fmtZ(c.net)}</div>`
      : "") +
    `<div>มูลค่าก่อนภาษี</div><div></div><div class="a">${fmt(c.base)}</div>` +
    `<div>ภาษีมูลค่าเพิ่ม (VAT)</div><div class="pc">${esc(q.vat)}%</div><div class="a">${fmt(c.vat)}</div>` +
    `<div class="tot"><span>จำนวนเงินรวมทั้งสิ้น</span><b>${fmt(c.total)}</b></div></div>`;
  const sumL =
    '<div class="sum sum-l">' +
    `<div><b>ยอดที่ต้องชำระสุทธิ</b></div><div></div><div class="a"><b>${fmt(c.payable)}</b></div>` +
    `<div class="words">${esc(c.words)}</div>${payRows}</div>`;

  const nl = (q.notes || []).filter((x) => x.trim());
  const notes = nl.length
    ? "<h3>หมายเหตุและเงื่อนไข</h3>" +
      nl
        .map((x) => {
          const ind = /^\s+/.test(x);
          const dash = /^\s+-\s/.test(x);
          return `<p${ind ? ` class="ind${dash ? " b" : ""}"` : ""}>${esc(x.trim())}</p>`;
        })
        .join("")
    : "";

  const sg = (title: string, g?: QuoteSig) =>
    `<div><div class="t">${title}</div><div class="sp">${g ? `<img alt="" src="${esc(g.img)}">` : ""}</div>` +
    `<div>(${g ? esc(g.by) : "......................................."})</div><div>วันที่ ${g ? dmy(g.at) : "...../...../........."}</div></div>`;
  const sig =
    sg("ผู้ออกเอกสาร (ผู้ขาย)", q.sig?.issuer) +
    sg("ผู้อนุมัติเอกสาร (ผู้ขาย)", q.sig?.approver) +
    `<div><div class="t">ตราประทับ (ผู้ขาย)</div><div class="stamp">${images.stamp ? `<img alt="" src="${esc(images.stamp)}">` : ""}</div></div>` +
    sg("ผู้รับเอกสาร (ลูกค้า)");

  const logo = images.logo || "/logo-lightmax.png";
  return (
    `<div class="p-head"><div class="p-co"><img class="p-logo" alt="LIGHT MAX SOLAR" src="${esc(logo)}">` +
    `<div class="p-coname">${esc(co.name)}</div><div>${esc(co.address)}</div><div>เลขประจำตัวผู้เสียภาษี ${esc(co.taxId)}</div>` +
    `<div>โทร ${esc(co.phone)} | LINE ${esc(co.line)} | ${esc(co.email)} | ${esc(co.web)}</div></div>` +
    '<div class="p-title"><h1>ใบเสนอราคา</h1><div>QUOTATION</div></div></div><div class="p-rule"></div>' +
    `<div class="p-info"><dl>${cust}</dl><div class="p-meta"><dl>${mt}</dl></div></div>` +
    `<div>${lines}</div><div class="p-foot"><div>${pay}${sumL}</div>${sum}</div><div class="p-notes">${notes}</div><div class="p-sign">${sig}</div>`
  );
}

// ---------- ดาวน์โหลด PDF (เหมือนเว็บเดิม: วาดหน้า A4 เป็นรูป แล้วตัดหน้าตรงรอยต่อแถว) ----------
// iPhone/iPad: รูปใหญ่เกินที่ Safari รับได้ และดาวน์โหลดตรงไม่ได้ — ใช้ความละเอียดต่ำลง แล้วให้กดแชร์/บันทึกอีกที
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export async function makePdf(html: string, docNo: string): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;z-index:-1";
  host.innerHTML = `<style>${PAPER_CSS}</style><div class="qp">${html}</div>`;
  document.body.appendChild(host);
  try {
    if (document.fonts?.ready) await document.fonts.ready;
    await Promise.all([...host.querySelectorAll("img")].map((im) => (im.complete ? null : new Promise((r) => ((im.onload = r), (im.onerror = r))))));
    const el = host.querySelector(".qp") as HTMLElement;
    const cv = await html2canvas(el, { scale: isIOS() ? 1.5 : 2, backgroundColor: "#ffffff", logging: false });
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const PW = 210;
    const PH = 297;
    const FOOT = 14;
    const MT = 12;
    const kpx = cv.width / PW;
    const strip = Math.round(FOOT * kpx);
    const mtop = Math.round(MT * kpx);
    const avail1 = Math.floor((PH - FOOT) * kpx);
    const availN = Math.floor((PH - FOOT - MT) * kpx);
    let segs: [number, number][] = [];
    if (cv.height <= avail1) segs = [[0, cv.height]];
    else {
      const top = el.getBoundingClientRect().top;
      const k = cv.width / el.offsetWidth;
      const np = [...el.querySelectorAll(".p-notes p")];
      np.pop();
      const brk = [...el.querySelectorAll(".p-head,.p-info,.ln,.sec,.sub,.p-foot"), ...np]
        .map((n) => Math.round((n.getBoundingClientRect().bottom - top) * k))
        .sort((x, y) => x - y);
      let y = 0;
      while (y < cv.height) {
        const av = y === 0 ? avail1 : availN;
        let end = Math.min(y + av, cv.height);
        if (end < cv.height) {
          const ok = brk.filter((v) => v <= end && v > y + av * 0.45);
          if (ok.length) end = ok[ok.length - 1];
        }
        segs.push([y, end]);
        y = end;
      }
    }
    segs.forEach((sg, i) => {
      const hh = sg[1] - sg[0];
      const mt = i ? mtop : 0;
      const pc = document.createElement("canvas");
      pc.width = cv.width;
      pc.height = mt + hh + strip;
      const cx = pc.getContext("2d")!;
      cx.fillStyle = "#fff";
      cx.fillRect(0, 0, pc.width, pc.height);
      cx.drawImage(cv, 0, sg[0], cv.width, hh, 0, mt, cv.width, hh);
      cx.fillStyle = "#5B6579";
      cx.font = `400 ${Math.round(strip * 0.21)}px "Noto Sans Thai", sans-serif`;
      cx.textAlign = "center";
      cx.textBaseline = "middle";
      cx.fillText(`${docNo}  ·  หน้า ${i + 1} / ${segs.length}`, cv.width / 2, mt + hh + strip / 2);
      let w = PW;
      let ph = pc.height / kpx;
      if (ph > PH) {
        w = (PW * PH) / ph;
        ph = PH;
      }
      if (i) pdf.addPage();
      pdf.addImage(pc.toDataURL("image/jpeg", 0.93), "JPEG", (PW - w) / 2, 0, w, ph);
    });
    return pdf.output("blob");
  } finally {
    host.remove();
  }
}

// ดาวน์โหลดในคอม
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// iPhone: เปิดเมนูแชร์ (บันทึกลงไฟล์ / ส่ง LINE) — ต้องเรียกตรงจากการกดปุ่ม
export async function sharePdf(blob: Blob, fileName: string): Promise<"shared" | "cancel" | "opened"> {
  const file = new File([blob], fileName, { type: "application/pdf" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName });
      return "shared";
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return "cancel";
    }
  }
  const url = URL.createObjectURL(blob);
  if (!window.open(url, "_blank")) location.href = url;
  return "opened";
}

// ---------- พิมพ์ (เปิดหน้าต่างใหม่ที่มีแต่ใบ แล้วสั่งพิมพ์) ----------
export function printPaper(html: string, title: string) {
  const w = window.open("", "_blank");
  if (!w) return false;
  const fontLink = document.querySelector('link[href*="Noto+Sans+Thai"]') as HTMLLinkElement | null;
  w.document.write(
    `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>${esc(title)}</title>` +
      (fontLink ? `<link rel="stylesheet" href="${esc(fontLink.href)}">` : "") +
      `<style>@page{size:A4;margin:12mm 0 14mm}body{margin:0}${PAPER_CSS}.qp{margin:0 auto;padding-top:0}</style></head>` +
      `<body><div class="qp">${html}</div><script>(document.fonts?document.fonts.ready:Promise.resolve()).then(function(){setTimeout(function(){window.print()},300)})<\/script></body></html>`
  );
  w.document.close();
  return true;
}
