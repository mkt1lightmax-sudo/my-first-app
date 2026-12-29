// แถบเตือน: มีรูปที่ส่งไม่ผ่าน
export default function FailedShots({ failed, onRetry }: { failed: { failed?: string }[]; onRetry: () => void }) {
  if (!failed.length) return null;
  return (
    <div className="flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
      <span className="flex-1">
        ยังไม่ได้ส่ง {failed.length} รูป ({failed[0].failed}) — อย่าเพิ่งปิดแอป
      </span>
      <button type="button" onClick={onRetry} className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium">
        ส่งใหม่
      </button>
    </div>
  );
}
