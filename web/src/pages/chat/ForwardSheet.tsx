import { useEffect, useState } from "react";
import { api, ApiError } from "../../lib/api";
import { CHANNEL_LABELS, type ChatMessage, type Conversation } from "../../lib/chat";
import { Avatar } from "./ChatListPage";

// ส่งต่อข้อความ / รูป / PDF ไปหาลูกค้าอีกห้อง — เลือกห้องปลายทาง (ค้นหาได้)
export default function ForwardSheet({
  message,
  currentConversationId,
  onDone,
  onClose,
}: {
  message: ChatMessage;
  currentConversationId: number;
  onDone: (text: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Conversation[] | null>(null);
  const [sendingTo, setSendingTo] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ view: "all" });
      if (q.trim()) p.set("q", q.trim());
      api
        .get<{ ok: true; conversations: Conversation[] }>(`/chat/conversations?${p}`)
        .then((d) => setList(d.conversations.filter((c) => c.id !== currentConversationId)))
        .catch(() => setList([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q, currentConversationId]);

  async function forwardTo(c: Conversation) {
    if (!window.confirm(`ส่งต่อให้ "${c.display_name || "ลูกค้า"}" (${CHANNEL_LABELS[c.channel] ?? c.channel})?`)) return;
    setSendingTo(c.id);
    setError(null);
    try {
      await api.post(`/chat/conversations/${c.id}/forward`, { messageId: message.id });
      onDone(`ส่งต่อให้ ${c.display_name || "ลูกค้า"} แล้ว`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ส่งต่อไม่สำเร็จ");
      setSendingTo(null);
    }
  }

  const preview = message.message_type === "image" ? "[รูปภาพ]" : message.text || "[ข้อความ]";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative flex max-h-[80vh] w-full max-w-md flex-col rounded-t-3xl bg-white p-4 pb-6 shadow-2xl sm:rounded-3xl">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-semibold text-gray-900">ส่งต่อให้ลูกค้า</span>
          <button onClick={onClose} className="text-sm text-gray-500">
            ปิด
          </button>
        </div>
        <p className="mb-3 truncate rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">⇢ {preview}</p>
        <input
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="🔍 ค้นหาชื่อลูกค้า"
          className="mb-2 w-full rounded-xl bg-gray-100 px-3 py-2 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-navy/30"
        />
        {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
        <div className="min-h-0 flex-1 divide-y divide-gray-100 overflow-y-auto">
          {list === null && <p className="py-4 text-center text-sm text-gray-400">กำลังโหลด...</p>}
          {list?.length === 0 && <p className="py-4 text-center text-sm text-gray-400">ไม่พบห้องแชท</p>}
          {list?.map((c) => (
            <button
              key={c.id}
              onClick={() => forwardTo(c)}
              disabled={sendingTo !== null}
              className="flex w-full items-center gap-3 px-1 py-2.5 text-left active:bg-gray-50 disabled:opacity-50"
            >
              <Avatar url={c.picture_url} channel={c.channel} size="h-10 w-10" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-gray-900">{c.display_name || "ลูกค้า"}</div>
                <div className="truncate text-xs text-gray-500">{CHANNEL_LABELS[c.channel] ?? c.channel}</div>
              </div>
              <span className="text-xs text-brand-navy">{sendingTo === c.id ? "กำลังส่ง..." : "ส่ง ›"}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
