// แอปอัปเดตแล้ว แต่หน้าที่เปิดค้างไว้ยังเป็นเวอร์ชันเก่า → ไฟล์บางส่วน (เช่น ตัวสร้าง PDF) หาไม่เจอ
// ไม่รีเฟรชให้เอง เพราะอาจมีข้อมูลที่กรอกค้างอยู่ — ขึ้นแถบให้พนักงานกดรีเฟรชเอง

export const STALE_MSG = "แอปมีอัปเดตใหม่ — กดรีเฟรชหน้า (F5) แล้วลองใหม่";

export function isStaleBuildError(e: unknown) {
  const m = e instanceof Error ? e.message : String(e ?? "");
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(m);
}

export function showUpdateBanner() {
  if (document.getElementById("stale-build-banner")) return;
  const bar = document.createElement("div");
  bar.id = "stale-build-banner";
  bar.style.cssText =
    "position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:9999;display:flex;gap:12px;align-items:center;" +
    "background:#1e2a5a;color:#fff;padding:10px 12px 10px 16px;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.2);font-size:14px;max-width:calc(100vw - 24px)";
  bar.innerHTML =
    '<span>แอปมีอัปเดตใหม่ — บันทึกงานที่กรอกค้างไว้ก่อน แล้วกดรีเฟรช</span>' +
    '<button style="background:#d7262e;color:#fff;border:0;border-radius:8px;padding:6px 12px;font-weight:600;white-space:nowrap;cursor:pointer">รีเฟรช</button>';
  bar.querySelector("button")!.addEventListener("click", () => location.reload());
  document.body.appendChild(bar);
}

export function watchStaleBuild() {
  // Vite ส่ง event นี้เมื่อโหลดไฟล์ย่อยไม่สำเร็จ
  window.addEventListener("vite:preloadError", () => showUpdateBanner());
  window.addEventListener("unhandledrejection", (e) => {
    if (isStaleBuildError(e.reason)) showUpdateBanner();
  });
}
