// ตัวอ่าน PDF (pdf.js) — โหลดครั้งเดียว ใช้ซ้ำ / เรียก preloadPdfjs() ล่วงหน้าตอนเปิดแชทที่มี PDF ให้กดเปิดแล้วเริ่มได้ทันที
type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let loading: Promise<PdfJs> | null = null;

export function loadPdfjs(): Promise<PdfJs> {
  if (!loading) {
    loading = Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")])
      .then(([pdfjs, worker]) => {
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        return pdfjs;
      })
      .catch((err) => {
        loading = null; // ลองใหม่ได้ครั้งหน้า
        throw err;
      });
  }
  return loading;
}

export function preloadPdfjs() {
  void loadPdfjs().catch(() => {});
}
