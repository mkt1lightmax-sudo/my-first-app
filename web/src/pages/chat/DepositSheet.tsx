import { useState } from "react";
import { api, ApiError } from "../../lib/api";
import type { Conversation } from "../../lib/chat";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });

// บันทึกมัดจำ (กดหลังเช็กว่าเงินเข้าจริง) → ลูกค้าขึ้นในแท็บ "มัดจำ"
export default function DepositSheet({
  conversation,
  onSaved,
  onClose,
}: {
  conversation: Conversation;
  onSaved: (c: Conversation) => void;
  onClose: () => void;
}) {
  const has = conversation.deposit_amount !== null;
  const [amount, setAmount] = useState(String(conversation.deposit_amount ?? 1000));
  const [date, setDate] = useState(conversation.deposit_date ?? today());
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(body: { amount: number | null; date?: string }) {
    setSaving(true);
    setError(null);
    try {
      const d = await api.put<{ ok: true; conversation: Conversation }>(`/chat/conversations/${conversation.id}/deposit`, body);
      onSaved(d.conversation);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "บันทึกไม่สำเร็จ");
      setSaving(false);
    }
  }

  function submit() {
    const n = Number(amount.replace(/[,\s฿]/g, ""));
    if (!Number.isFinite(n) || n <= 0) return setError("ใส่ยอดมัดจำเป็นตัวเลขมากกว่า 0");
    if (!date) return setError("เลือกวันที่โอน");
    save({ amount: n, date });
  }

  const field = "w-full rounded-2xl bg-gray-100 px-4 py-3 text-gray-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-navy/30";
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative w-full max-w-md space-y-4 rounded-t-3xl bg-white px-5 pb-6 pt-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <button onClick={onClose} className="text-sm text-gray-500">
            ปิด
          </button>
          <span className="text-base font-semibold text-gray-900">{has ? "แก้ไขมัดจำ" : "บันทึกมัดจำ"}</span>
          <span className="w-8" />
        </div>
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-gray-500">ยอดที่โอน (บาท)</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${field} text-lg font-semibold`} />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-gray-500">วันที่โอน</span>
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className={field} />
        </label>
        <p className="text-xs text-gray-500">เช็กว่าเงินเข้าบัญชีจริงก่อนกด — ทุกคนที่เข้าหน้าแชทได้จะเห็นลูกค้านี้ในแท็บ "มัดจำ"</p>
        {error && <p className="text-sm text-brand-red">{error}</p>}
        <button onClick={submit} disabled={saving} className="w-full rounded-2xl bg-brand-navy py-3.5 text-sm font-semibold text-white disabled:opacity-50">
          {saving ? "กำลังบันทึก..." : has ? "บันทึก" : "ยืนยันรับมัดจำ"}
        </button>
        {has && (
          <button
            onClick={() => (confirmCancel ? save({ amount: null }) : setConfirmCancel(true))}
            disabled={saving}
            className="w-full rounded-2xl py-2 text-sm font-medium text-brand-red disabled:opacity-50"
          >
            {confirmCancel ? "กดอีกครั้งเพื่อยืนยันยกเลิกมัดจำ" : "ยกเลิกมัดจำ"}
          </button>
        )}
      </div>
    </div>
  );
}
