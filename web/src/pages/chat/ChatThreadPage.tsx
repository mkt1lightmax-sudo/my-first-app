import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError } from "../../lib/api";
import { CHANNEL_LABELS, formatBaht, formatDeposit, metaNoteText, metaReplyHoursLeft, ticketNumber, type ChatMessage, type Conversation } from "../../lib/chat";
import TicketDetailsSheet from "./TicketDetailsSheet";
import DepositSheet from "./DepositSheet";
import CustomerInfoCard from "./CustomerInfoCard";
import StickerPicker, { rememberSticker } from "./StickerPicker";
import ShopStickerPicker, { type ShopSticker } from "./ShopStickerPicker";
import MessageContent, { isBareMedia, isPhoto, thumbUrl, TYPE_LABELS } from "./MessageContent";
import ImageViewer from "./ImageViewer";
import FileViewer from "./FileViewer";
import { preloadPdfjs } from "./pdfLoader";
import { Avatar } from "./ChatListPage";
import CustomerPanel from "./CustomerPanel";
import { useAuth } from "../../context/AuthContext";
import { can, isOwner } from "../../lib/permissions";
import DeleteCustomerSheet from "./DeleteCustomerSheet";
import ForwardSheet from "./ForwardSheet";
import { hasMedia, saveMedia, shareMedia } from "./mediaActions";
import { BookmarkIcon, CheckCircleIcon, ChevronLeftIcon, ImageIcon, MoreIcon, SendIcon } from "../../components/icons";
import { blobToBase64, prepareImage, type PreparedImage } from "../../lib/imageResize";
import { FULL_RELOAD_MS, subscribeChatPulse } from "../../lib/chatPulse";
import TypingDots from "./TypingDots";

export default function ChatThreadPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { staff: me } = useAuth();
  const [viewOnly, setViewOnly] = useState(false); // ลูกค้ามัดจำของคนอื่น — เปิดอ่านได้อย่างเดียว
  const canReply = can(me, "chat.reply") && !viewOnly;
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // มือถือ: แชทนี้มีไฟล์ PDF → โหลดตัวอ่าน PDF ไว้ก่อน กดเปิดแล้วขึ้นเร็ว
  const hasPdf = messages.some((m) => m.message_type === "file" && /\.pdf$/i.test(String(m.meta?.fileName || m.text || "")));
  useEffect(() => {
    if (hasPdf && window.matchMedia("(pointer: coarse)").matches) preloadPdfjs();
  }, [hasPdf]);
  // การ์ดที่ Messenger สร้างเอง (เช่น การ์ดสลิป/ขอโอนเงิน) ไม่มีข้อมูลให้แสดง — การ์ดติดกันรวมเป็นบรรทัดเดียว
  const shown = useMemo(() => {
    const out: { m: ChatMessage; cards: number }[] = [];
    for (const m of messages) {
      const last = out[out.length - 1];
      if (isBlankCard(m) && last && isBlankCard(last.m)) last.cards++;
      else out.push({ m, cards: isBlankCard(m) ? 1 : 0 });
    }
    return out;
  }, [messages]);
  const photos = useMemo(() => messages.filter(isPhoto), [messages]);
  const [photoId, setPhotoId] = useState<number | null>(null); // รูปที่เปิดดูเต็มจออยู่
  const [fileMsg, setFileMsg] = useState<ChatMessage | null>(null); // ไฟล์ที่เปิดดูอยู่
  const byId = useMemo(() => new Map(messages.map((m) => [m.id, m])), [messages]);
  // ข้อความของเราอันล่าสุดที่ลูกค้าอ่านแล้ว → ขึ้น "อ่านแล้ว" ใต้อันนั้นอันเดียว (แบบ LINE)
  const readUpToId = useMemo(() => {
    const at = conversation?.customer_read_at ? new Date(conversation.customer_read_at).getTime() : 0;
    if (!at) return null;
    let id: number | null = null;
    for (const m of messages) if (m.direction === "out" && new Date(m.created_at).getTime() <= at + 1000) id = m.id;
    return id;
  }, [messages, conversation?.customer_read_at]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<PreparedImage[]>([]);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  // ข้อความที่กำลังตอบกลับ (Reply)
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [infoOpen, setInfoOpen] = useState(false); // มือถือ: กางแถบข้อมูลลูกค้า/ทิกเก็ต
  // กดค้างที่ข้อความ → แถบเมนูเล็ก (ตอบกลับ / คัดลอก) ลอยเหนือข้อความนั้น
  const [actionFor, setActionFor] = useState<{ m: ChatMessage; rect: DOMRect } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [forwardMsg, setForwardMsg] = useState<ChatMessage | null>(null); // ส่งต่อข้อความ/รูปไปห้องอื่น
  const textRef = useRef<HTMLTextAreaElement>(null);
  // ช่องพิมพ์สูงตามข้อความ สูงสุดประมาณ 5 บรรทัด แล้วค่อยเลื่อนในช่อง
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
    el.style.overflowY = el.scrollHeight > 150 ? "auto" : "hidden";
  }, [text]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [stickerOpen, setStickerOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [depositOpen, setDepositOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false); // กำลังลากไฟล์มาวาง
  const dragDepth = useRef(0);
  const [typing, setTyping] = useState<string[]>([]); // คนอื่นในทีมที่กำลังพิมพ์ตอบห้องนี้
  const lastTypingPing = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null); // กล่องที่เลื่อนดูข้อความ
  const contentRef = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);
  const stickToBottom = useRef(true); // ผู้ใช้อยู่ล่างสุดอยู่ไหม (ถ้าเลื่อนขึ้นไปอ่านของเก่า จะไม่ดึงลงเอง)

  const idRef = useRef(id);
  idRef.current = id;
  const synced = useRef<{ version: string | null; at: number; busy: number }>({ version: null, at: 0, busy: 0 }); // เวอร์ชันของห้องที่โชว์อยู่

  function load() {
    const mine = (synced.current.busy = synced.current.at = Date.now());
    return api
      .get<{ ok: true; version: string; conversation: Conversation; viewOnly?: boolean; messages: ChatMessage[]; typing?: string[] }>(`/chat/conversations/${id}/messages`)
      .then((data) => {
        if (idRef.current !== id) return; // เปลี่ยนห้องไปแล้วระหว่างรอ
        synced.current.version = data.version;
        setConversation(data.conversation);
        setMessages(data.messages);
        setViewOnly(!!data.viewOnly);
        setTyping(data.typing ?? []);
      })
      .catch((err) => idRef.current === id && setError(err instanceof ApiError ? err.message : "โหลดแชทไม่สำเร็จ"))
      .finally(() => {
        if (synced.current.busy === mine) synced.current.busy = 0;
      });
  }

  useEffect(() => {
    synced.current.version = null;
    load();
    // เช็กข้อความใหม่ทุก 5 วินาที (เฉพาะตอนเปิดดูหน้าจอ) — โหลดทั้งห้องเฉพาะตอนมีอะไรเปลี่ยน
    return subscribeChatPulse({
      fast: true,
      conv: Number(id),
      onPulse: (p) => {
        if (!p || p.conv !== Number(id)) return;
        setTyping(p.typing[p.conv] ? [p.typing[p.conv]] : []);
        const { version, at, busy } = synced.current;
        if (busy && Date.now() - busy < 20000) return;
        if (p.thread !== version || Date.now() - at >= FULL_RELOAD_MS) load();
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // เปลี่ยนห้องแชท → เริ่มใหม่ที่ล่างสุด
  useEffect(() => {
    lastCount.current = 0;
    stickToBottom.current = true;
    setTyping([]);
    setPhotoId(null);
  }, [id]);

  // บอกทีมว่าเรากำลังพิมพ์ — ส่งสัญญาณอย่างมากทุก 4 วินาที; ลบข้อความหมด/ออกจากห้อง = หยุดพิมพ์
  function signalTyping(value: string) {
    const now = Date.now();
    if (value.trim()) {
      if (now - lastTypingPing.current < 4000) return;
      lastTypingPing.current = now;
      api.post(`/chat/conversations/${id}/typing`, { typing: true }).catch(() => {});
    } else if (lastTypingPing.current) {
      lastTypingPing.current = 0;
      api.post(`/chat/conversations/${id}/typing`, { typing: false }).catch(() => {});
    }
  }
  useEffect(() => {
    const convoId = id;
    return () => {
      if (lastTypingPing.current) api.post(`/chat/conversations/${convoId}/typing`, { typing: false }).catch(() => {});
      lastTypingPing.current = 0;
    };
  }, [id]);

  // เลื่อนลงล่างสุดเมื่อมีข้อความใหม่ — เลื่อนเฉพาะกล่องข้อความ ไม่ให้ทั้งหน้ากระโดด
  // เปิดแชทครั้งแรก: ไปล่างสุดทันทีไม่ต้องเลื่อนแบบแอนิเมชัน
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || messages.length === lastCount.current) return;
    const first = lastCount.current === 0;
    const mine = messages[messages.length - 1]?.direction === "out";
    lastCount.current = messages.length;
    if (first || mine || stickToBottom.current) {
      stickToBottom.current = true;
      el.scrollTo({ top: el.scrollHeight, behavior: first ? "auto" : "smooth" });
    }
  }, [messages]);

  // รูปโหลดเสร็จทีหลังทำให้ความสูงเปลี่ยน → ถ้าอยู่ล่างสุดอยู่แล้ว ให้ค้างไว้ล่างสุด
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    const ro = new ResizeObserver(() => {
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(content);
    // กล่องแชทเตี้ยลง (แถบ "ตอบกลับ" โผล่ / ช่องพิมพ์ขยาย) → ยังเห็นข้อความล่าสุด
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // แนบรูป: เลือก → ย่อในเครื่อง → ดูตัวอย่าง → ส่ง
  // เลือกได้หลายรูป (สูงสุด MAX_IMAGES) — PDF ส่งได้ทีละไฟล์
  async function pickFiles(files: File[]) {
    setError(null);
    const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
    if (files.length === 1 && isPdf(files[0])) {
      if (files[0].size > MAX_PDF_BYTES) {
        setError("ไฟล์ PDF ใหญ่เกิน 3MB — ลองบีบอัดไฟล์ก่อนส่ง");
        return;
      }
      setPendingFile(files[0]);
      return;
    }
    const images = files.filter((f) => !isPdf(f));
    const notes: string[] = [];
    if (images.length < files.length) notes.push("PDF ส่งได้ทีละไฟล์ — แยกส่งอีกครั้ง");
    if (images.length > MAX_IMAGES) notes.push(`ส่งได้ครั้งละ ${MAX_IMAGES} รูป — เลือกไว้ ${MAX_IMAGES} รูปแรก`);
    const prepared: PreparedImage[] = [];
    for (const f of images.slice(0, MAX_IMAGES)) {
      try {
        prepared.push(await prepareImage(f));
      } catch {
        notes.push(`เปิดรูป ${f.name} ไม่สำเร็จ`);
      }
    }
    if (notes.length) setError(notes.join(" · "));
    if (prepared.length) setPending(prepared);
  }

  function cancelImage() {
    pending.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    setPending([]);
    setError(null);
  }

  function removePending(i: number) {
    setPending((prev) => {
      URL.revokeObjectURL(prev[i].previewUrl);
      return prev.filter((_, j) => j !== i);
    });
  }

  // ส่งทีละรูปตามลำดับ — รูปที่ส่งแล้วหายจากรายการ ถ้ารูปไหนพลาด หยุดไว้ให้กดส่งที่เหลือใหม่ได้
  async function sendImage() {
    if (!pending.length || sending) return;
    setSending(true);
    setError(null);
    let left = [...pending];
    try {
      while (left.length) {
        const img = left[0];
        const data = await blobToBase64(img.blob);
        const d = await api.post<{ ok: true; message: ChatMessage }>(`/chat/conversations/${id}/images`, {
          data,
          contentType: img.contentType,
          replyTo: replyTo?.id,
        });
        setMessages((prev) => [...prev, d.message]);
        setReplyTo(null);
        URL.revokeObjectURL(img.previewUrl);
        left = left.slice(1);
        setPending(left);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "ส่งรูปไม่สำเร็จ";
      setError(left.length > 1 ? `${msg} — เหลืออีก ${left.length} รูป กดส่งอีกครั้งได้` : msg);
    } finally {
      setSending(false);
    }
  }

  async function sendFile() {
    if (!pendingFile || sending) return;
    setSending(true);
    setError(null);
    try {
      const data = await blobToBase64(pendingFile);
      const d = await api.post<{ ok: true; message: ChatMessage }>(`/chat/conversations/${id}/files`, {
        data,
        fileName: pendingFile.name,
        replyTo: replyTo?.id,
      });
      setMessages((prev) => [...prev, d.message]);
      setReplyTo(null);
      setPendingFile(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ส่งไฟล์ไม่สำเร็จ");
    } finally {
      setSending(false);
    }
  }

  async function sendSticker(s: { packageId: number; stickerId: number }) {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const d = await api.post<{ ok: true; message: ChatMessage }>(`/chat/conversations/${id}/stickers`, { ...s, replyTo: replyTo?.id });
      setMessages((prev) => [...prev, d.message]);
      setReplyTo(null);
      rememberSticker(s);
      setStickerOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ส่งสติกเกอร์ไม่สำเร็จ");
      setStickerOpen(false);
    } finally {
      setSending(false);
    }
  }

  async function sendShopSticker(s: ShopSticker) {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const d = await api.post<{ ok: true; message: ChatMessage }>(`/chat/conversations/${id}/shop-stickers`, {
        stickerId: s.id,
        replyTo: replyTo?.id,
      });
      setMessages((prev) => [...prev, d.message]);
      setReplyTo(null);
      setStickerOpen(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ส่งสติกเกอร์ไม่สำเร็จ");
      setStickerOpen(false);
    } finally {
      setSending(false);
    }
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setError(null);
    try {
      const data = await api.post<{ ok: true; message: ChatMessage }>(`/chat/conversations/${id}/messages`, {
        text: value,
        replyTo: replyTo?.id,
      });
      setMessages((prev) => [...prev, data.message]);
      setText("");
      lastTypingPing.current = 0; // เซิร์ฟเวอร์ลบสถานะ "กำลังพิมพ์" ให้แล้วตอนส่ง
      setReplyTo(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ส่งข้อความไม่สำเร็จ");
    } finally {
      setSending(false);
    }
  }

  // ปุ่มจัดการทิกเก็ต (ปิด / เปิดใหม่ / สแปม / ติดตาม)
  async function action(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    setMenuOpen(false);
    try {
      const d = await api.post<{ ok: true; conversation?: Conversation }>(`/chat/conversations/${id}/${path}`, body);
      if (d.conversation) setConversation(d.conversation);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ทำรายการไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  async function markUnread() {
    setMenuOpen(false);
    try {
      await api.post(`/chat/conversations/${id}/unread`);
      navigate("/chat");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ทำรายการไม่สำเร็จ");
    }
  }

  const hoursLeft = conversation ? metaReplyHoursLeft(conversation) : null;
  const closed = conversation?.status === "closed";
  // คอม: ลากรูป/PDF มาวางในหน้าแชท หรือ Ctrl+V วางรูป → ขึ้นหน้าดูก่อนส่ง (เหมือนกดปุ่มแนบ)
  const canAttach = canReply && !closed && !sending && !pending.length && !pendingFile;
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  // ส่งไม่ได้ตอนนี้ (ปิดแชท/กำลังส่ง/มีรูปรอส่ง) ก็ยังกันไม่ให้เบราว์เซอร์เปิดไฟล์ทับหน้าแชท
  const dropHandlers = {
    onDragEnter: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current++;
      setDragOver(true);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = canAttach ? "copy" : "none";
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDragOver(false);
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragOver(false);
      const files = Array.from(e.dataTransfer.files);
      if (files.length && canAttach) pickFiles(files);
    },
  };

  return (
    <div
      {...dropHandlers}
      className="relative -mx-4 -my-5 flex h-[100dvh] flex-col bg-gray-50 md:-mx-6 md:h-[calc(100dvh-3.5rem)] lg:m-0 lg:h-full"
    >
      {dragOver && canAttach && (
        <div className="pointer-events-none absolute inset-2 z-40 flex flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-brand-navy bg-white/90 text-brand-navy">
          <ImageIcon className="h-10 w-10" />
          <p className="text-base font-semibold">วางรูปหรือไฟล์ PDF ที่นี่</p>
          <p className="text-xs text-gray-500">ส่งให้ {conversation?.display_name || "ลูกค้า"} — จะให้ดูก่อนส่ง</p>
        </div>
      )}
      {/* หัวแชท */}
      <div className="relative flex items-center gap-2 border-b border-gray-100 bg-white px-2 py-2">
        <Link to="/chat" className="flex h-10 w-10 items-center lg:hidden justify-center rounded-full text-gray-700 active:bg-gray-100" aria-label="กลับ">
          <ChevronLeftIcon className="h-6 w-6" />
        </Link>
        <Avatar url={conversation?.picture_url ?? null} channel={conversation?.channel} size="h-10 w-10" />
        <div className="min-w-0 flex-1 pl-1">
          <div className="truncate text-[17px] font-semibold text-gray-900">{conversation?.display_name || "ลูกค้า"}</div>
          {conversation && (
            <div className="truncate text-xs text-gray-500">
              {CHANNEL_LABELS[conversation.channel]}
              {conversation.account_name ? ` · ${conversation.account_name}` : ""}
            </div>
          )}
        </div>

        {conversation && (
          <>
            {!viewOnly && <HeaderButton
              label={conversation.followed ? "เลิกติดตาม" : "ติดตาม"}
              onClick={() => action("follow", { follow: !conversation.followed })}
              disabled={busy}
            >
              <BookmarkIcon filled={conversation.followed} className={`h-5 w-5 ${conversation.followed ? "text-amber-500" : ""}`} />
            </HeaderButton>}
            {canReply && !closed && (
              <button
                onClick={() => action("close")}
                disabled={busy}
                className="flex items-center gap-1 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200 disabled:opacity-50"
              >
                <CheckCircleIcon className="h-4 w-4" />
                ปิดทิกเก็ต
              </button>
            )}
            {canReply && (
              <HeaderButton label="เพิ่มเติม" onClick={() => setMenuOpen((v) => !v)}>
                <MoreIcon className="h-5 w-5" />
              </HeaderButton>
            )}
          </>
        )}

        {menuOpen && conversation && (
          <>
            <div className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />
            <div className="absolute right-2 top-14 z-30 w-60 overflow-hidden rounded-2xl bg-white py-1 shadow-xl ring-1 ring-gray-100">
              <MenuItem
                onClick={() => {
                  setMenuOpen(false);
                  setDepositOpen(true);
                }}
              >
                {conversation.deposit_amount === null ? "บันทึกมัดจำ" : "แก้ไข / ยกเลิกมัดจำ"}
              </MenuItem>
              <MenuItem onClick={markUnread}>ทำเครื่องหมายว่ายังไม่อ่าน</MenuItem>
              {closed && <MenuItem onClick={() => action("reopen")}>เปิดทิกเก็ตอีกครั้ง</MenuItem>}
              <MenuItem danger={!conversation.is_spam} onClick={() => action("spam", { spam: !conversation.is_spam })}>
                {conversation.is_spam ? "ไม่ใช่สแปม" : "ทำเครื่องหมายว่าเป็นสแปม"}
              </MenuItem>
              {isOwner(me) && (
                <MenuItem
                  danger
                  onClick={() => {
                    setMenuOpen(false);
                    setDeleteOpen(true);
                  }}
                >
                  ลบข้อมูลลูกค้านี้ทั้งหมด…
                </MenuItem>
              )}
            </div>
          </>
        )}
      </div>

      {/* มือถือ: แถบเล็กแถบเดียว กดเพื่อกาง ผู้ดูแล / ข้อมูลลูกค้า / ทิกเก็ต */}
      {conversation && (
        <button
          onClick={() => setInfoOpen((v) => !v)}
          className="flex items-center gap-2 border-b border-gray-100 bg-white px-4 py-2 text-left text-xs text-gray-500 md:hidden"
        >
          <span>
            ผู้ดูแล: <span className={conversation.assigned_staff_name ? "font-medium text-brand-navy" : ""}>{conversation.assigned_staff_name ?? "ยังไม่มี"}</span>
          </span>
          <span>· <span className="font-mono">{ticketNumber(conversation)}</span></span>
          {conversation.deal_amount !== null && <span className="font-semibold text-gray-800">· {formatBaht(conversation.deal_amount)}</span>}
          {conversation.deposit_amount !== null && <span className="font-semibold text-emerald-700">· มัดจำแล้ว</span>}
          <span className="ml-auto text-brand-navy">{infoOpen ? "ซ่อน ▴" : "ข้อมูล ▾"}</span>
        </button>
      )}
      <div className={`${infoOpen ? "" : "hidden"} md:block`}>
      {conversation && <CustomerPanel conversation={conversation} canEdit={canReply} onChange={setConversation} />}
      {conversation && <CustomerInfoCard conversation={conversation} canEdit={canReply} onChange={setConversation} />}
      {conversation && (
        <button
          onClick={() => setTicketOpen(true)}
          className="flex items-center gap-2 border-b border-gray-100 bg-white px-4 py-2.5 text-left active:bg-gray-50"
        >
          <span className="font-mono text-xs text-gray-500">{ticketNumber(conversation)}</span>
          {conversation.deal_amount !== null && (
            <span className="text-sm font-semibold text-gray-900">{formatBaht(conversation.deal_amount)}</span>
          )}
          {conversation.deal_outcome && (
            <span
              className={`rounded-full px-2 py-0.5 text-[13px] font-medium ${
                conversation.deal_outcome === "won" ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200" : "bg-red-50 text-brand-red ring-1 ring-red-200"
              }`}
            >
              {conversation.deal_outcome === "won" ? "ปิดการขายได้" : "ปิดการขายไม่ได้"}
            </span>
          )}
          <span className="ml-auto text-xs text-brand-navy">
            {conversation.deal_amount === null && !conversation.deal_outcome && canReply ? "+ ยอดขาย" : "รายละเอียดทิกเก็ต"} ›
          </span>
        </button>
      )}
      {conversation && (canReply || conversation.deposit_amount !== null) && (
        <button
          onClick={() => setDepositOpen(true)}
          disabled={!canReply}
          className="flex w-full items-center gap-2 border-b border-gray-100 bg-white px-4 py-2 text-left text-xs active:bg-gray-50"
        >
          {conversation.deposit_amount !== null ? (
            <>
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[13px] font-medium text-emerald-700 ring-1 ring-emerald-200">
                {formatDeposit(conversation)}
              </span>
              {conversation.deposit_by_name && <span className="truncate text-gray-400">บันทึกโดย {conversation.deposit_by_name}</span>}
              {canReply && <span className="ml-auto text-brand-navy">แก้ไข ›</span>}
            </>
          ) : (
            <span className="ml-auto text-brand-navy">+ บันทึกมัดจำ ›</span>
          )}
        </button>
      )}
      </div>
      {depositOpen && conversation && (
        <DepositSheet
          conversation={conversation}
          onSaved={(c) => {
            setConversation(c);
            setDepositOpen(false);
            load();
          }}
          onClose={() => setDepositOpen(false)}
        />
      )}
      {ticketOpen && conversation && (
        <TicketDetailsSheet
          conversation={conversation}
          canEdit={canReply}
          onSaved={(c) => {
            setConversation(c);
            setTicketOpen(false);
            load();
          }}
          onClose={() => setTicketOpen(false)}
        />
      )}
      {conversation?.is_spam && <div className="bg-amber-50 px-4 py-2 text-xs text-amber-800">แชทนี้ถูกทำเครื่องหมายว่าเป็นสแปม</div>}

      {/* ข้อความ */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="flex-1 overflow-y-auto overscroll-contain px-3 py-4"
      >
        <div ref={contentRef}>
        {shown.map(({ m, cards }, i) => {
          const prev = shown[i - 1]?.m;
          const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
          return (
            <div key={m.id} id={`msg-${m.id}`} className="rounded-2xl transition-colors duration-700">
              {newDay && <DateDivider iso={m.created_at} />}
              {cards > 0 ? (
                <p className="my-2 text-center text-xs text-gray-400">
                  💳 Messenger สร้างการ์ดอัตโนมัติ{cards > 1 ? ` ${cards} ใบ` : ""} ·{" "}
                  {new Date(m.created_at).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}
                </p>
              ) : (
              <MessageBubble
                m={m}
                quoted={m.meta?.replyTo ? byId.get(m.meta.replyTo.id) : undefined}
                read={m.id === readUpToId}
                customerName={conversation?.display_name || "ลูกค้า"}
                pageName={conversation?.account_name || "ร้าน"}
                onLongPress={(rect) => setActionFor({ m, rect })}
                onOpenMedia={() => (isPhoto(m) ? setPhotoId(m.id) : setFileMsg(m))}
                onReply={
                  canReply && !closed && canQuote(m, conversation?.channel)
                    ? () => {
                        setReplyTo(m);
                        textRef.current?.focus();
                      }
                    : undefined
                }
              />
              )}
            </div>
          );
        })}
        </div>
      </div>

      {hoursLeft !== null && !closed && (
        <p
          className={`px-4 py-1.5 text-center text-[13px] ${
            hoursLeft <= 0 ? "bg-red-50 text-brand-red" : hoursLeft < 3 ? "bg-amber-50 text-amber-700" : "bg-gray-100 text-gray-500"
          }`}
        >
          {hoursLeft <= 0
            ? "เกิน 24 ชม. หลังลูกค้าทักล่าสุดแล้ว — Meta ไม่ให้ตอบ ต้องรอลูกค้าทักมาใหม่"
            : `ตอบได้อีกประมาณ ${hoursLeft < 1 ? "ไม่ถึง 1" : Math.floor(hoursLeft)} ชม. (กฎ 24 ชม. ของ Meta)`}
        </p>
      )}
      {error && <p className="bg-white px-4 pt-2 text-sm text-brand-red">{error}</p>}

      {/* ช่องพิมพ์ / สถานะปิด */}
      {!canReply ? (
        <p className="border-t border-gray-100 bg-white px-4 py-3.5 text-center text-xs text-gray-500">
          {viewOnly
            ? `ลูกค้ามัดจำ — ดูได้อย่างเดียว${conversation?.assigned_staff_name ? ` (ผู้ดูแล: ${conversation.assigned_staff_name})` : ""}`
            : "คุณดูแชทได้อย่างเดียว ตอบกลับไม่ได้"}
        </p>
      ) : closed ? (
        <div className="border-t border-gray-100 bg-white px-4 pb-4 pt-3 text-center">
          <p className="mb-2.5 text-sm text-gray-500">ทิกเก็ตนี้ปิดแล้ว</p>
          <button
            onClick={() => action("reopen")}
            disabled={busy}
            className="w-full rounded-2xl bg-brand-navy py-3 text-sm font-semibold text-white disabled:opacity-50"
          >
            เปิดทิกเก็ตอีกครั้ง
          </button>
        </div>
      ) : (
        <>
        {typing.length > 0 && (
          <div className="flex items-center gap-1.5 border-t border-gray-100 bg-white px-4 pt-1.5 text-xs text-brand-navy">
            <TypingDots />
            <span className="truncate">{typing.join(", ")} กำลังพิมพ์…</span>
          </div>
        )}
        {replyTo && (
          <div className="flex items-center gap-2 border-t border-gray-100 bg-gray-50 px-4 py-2">
            <div className="min-w-0 flex-1 border-l-2 border-brand-navy pl-2">
              <div className="text-xs font-medium text-brand-navy">ตอบกลับ{replyTo.direction === "out" ? "ข้อความของเรา" : conversation?.display_name ? ` ${conversation.display_name}` : "ลูกค้า"}</div>
              <div className="truncate text-sm text-gray-600">{replyTo.text || "[ข้อความ]"}</div>
            </div>
            <button type="button" onClick={() => setReplyTo(null)} aria-label="ยกเลิกการตอบกลับ" className="px-2 text-xl leading-none text-gray-400">
              ×
            </button>
          </div>
        )}
        <form onSubmit={handleSend} className="flex items-end gap-2 border-t border-gray-100 bg-white px-3 py-2.5">
          <input
            ref={fileRef}
            type="file"
            accept="image/*,application/pdf,.pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = ""; // เลือกรูปเดิมซ้ำได้
              if (files.length) pickFiles(files);
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={sending}
            aria-label="แนบรูปหรือไฟล์ PDF"
            title="แนบรูปหรือไฟล์ PDF"
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-gray-500 transition active:bg-gray-100 disabled:opacity-40"
          >
            <ImageIcon className="h-6 w-6" />
          </button>
          {conversation && (
            <button
              type="button"
              onClick={() => setStickerOpen(true)}
              disabled={sending}
              aria-label="สติกเกอร์"
              title="สติกเกอร์"
              className="-ml-2 flex h-11 w-9 flex-shrink-0 items-center justify-center rounded-full text-2xl leading-none transition active:bg-gray-100 disabled:opacity-40"
            >
              😊
            </button>
          )}
          <textarea
            ref={textRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (canReply) signalTyping(e.target.value);
            }}
            onPaste={(e) => {
              // วางรูปที่คัดลอก/แคปหน้าจอ (Ctrl+V / Cmd+V) — ข้อความธรรมดาวางตามปกติ
              const files = Array.from(e.clipboardData.files).filter(
                (f) => f.type.startsWith("image/") || f.type === "application/pdf",
              );
              if (!files.length || !canAttach) return;
              e.preventDefault();
              pickFiles(files);
            }}
            onKeyDown={(e) => {
              // Enter = ส่ง, Shift+Enter = ขึ้นบรรทัดใหม่ (บนคอม)
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSend(e as unknown as FormEvent);
              }
            }}
            rows={1}
            placeholder="พิมพ์ข้อความ..."
            className="min-h-[44px] min-w-0 flex-1 resize-none rounded-3xl bg-gray-100 px-4 py-2.5 text-[17px] focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-navy/30"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            aria-label="ส่ง"
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-brand-navy text-white transition disabled:bg-gray-200 disabled:text-gray-400"
          >
            <SendIcon className="h-5 w-5" />
          </button>
        </form>
        </>
      )}

      {photoId !== null && <ImageViewer images={photos} startId={photoId} onClose={() => setPhotoId(null)} />}
      {fileMsg && <FileViewer m={fileMsg} onClose={() => setFileMsg(null)} />}

      {deleteOpen && conversation && (
        <DeleteCustomerSheet
          conversation={conversation}
          onDeleted={() => navigate("/chat")}
          onClose={() => setDeleteOpen(false)}
        />
      )}

      {/* เมนูกดค้าง / คลิกขวาที่ข้อความ: แถบเล็กสีเข้ม ลอยเหนือข้อความ (ชิดบนจอ → ไปอยู่ใต้ข้อความ) */}
      {actionFor && (() => {
        const { m: am, rect } = actionFor;
        const close = () => setActionFor(null);
        const flash = (t: string) => {
          if (!t) return;
          setToast(t);
          setTimeout(() => setToast(null), 2000);
        };
        const run = async (fn: () => Promise<string>) => {
          close();
          try {
            flash(await fn());
          } catch (err) {
            flash(err instanceof Error ? err.message : "ทำรายการไม่สำเร็จ");
          }
        };
        const isText = am.message_type === "text" && Boolean(am.text);
        const actions: { icon: string; label: string; onClick: () => void }[] = [];
        if (canReply && !closed && canQuote(am, conversation?.channel)) {
          actions.push({
            icon: "↩",
            label: "ตอบกลับ",
            onClick: () => {
              setReplyTo(am);
              close();
              textRef.current?.focus();
            },
          });
        }
        if (isText) {
          actions.push({
            icon: "⧉",
            label: "คัดลอก",
            onClick: () =>
              run(async () => {
                const t = am.text || "";
                try {
                  await navigator.clipboard.writeText(t);
                } catch {
                  // เบราว์เซอร์เก่า: ใช้วิธีสำรอง
                  const ta = document.createElement("textarea");
                  ta.value = t;
                  document.body.appendChild(ta);
                  ta.select();
                  document.execCommand("copy");
                  ta.remove();
                }
                return "คัดลอกแล้ว";
              }),
          });
        }
        if (hasMedia(am)) {
          actions.push({ icon: "⬇", label: "บันทึก", onClick: () => run(() => saveMedia(am)) });
          actions.push({ icon: "↗", label: "แชร์", onClick: () => run(() => shareMedia(am)) });
        }
        if (canReply && (isText || hasMedia(am))) {
          actions.push({
            icon: "⇢",
            label: "ส่งต่อ",
            onClick: () => {
              setForwardMsg(am);
              close();
            },
          });
        }
        if (actions.length === 0) return null;
        const menuW = actions.length * 64 + 8;
        const left = Math.min(Math.max(8, rect.left + rect.width / 2 - menuW / 2), window.innerWidth - menuW - 8);
        const above = rect.top > 90;
        const top = above ? rect.top - 66 : Math.min(rect.bottom + 8, window.innerHeight - 74);
        return (
          <div className="fixed inset-0 z-50" onClick={close} onTouchMove={close}>
            <div
              className="absolute flex rounded-2xl bg-gray-900/90 px-1 py-1 text-white shadow-lg backdrop-blur"
              style={{ left, top }}
              onClick={(e) => e.stopPropagation()}
            >
              {actions.map((a) => (
                <button
                  key={a.label}
                  onClick={a.onClick}
                  className="flex w-16 flex-col items-center gap-0.5 rounded-xl py-1.5 active:bg-white/15 md:hover:bg-white/10"
                >
                  <span className="text-lg leading-none" aria-hidden>
                    {a.icon}
                  </span>
                  <span className="text-[11px]">{a.label}</span>
                </button>
              ))}
            </div>
            {/* กรอบเน้นข้อความที่เลือก */}
            <div
              className="pointer-events-none absolute rounded-2xl ring-2 ring-brand-navy/30"
              style={{ left: rect.left - 3, top: rect.top - 3, width: rect.width + 6, height: rect.height + 6 }}
            />
          </div>
        );
      })()}
      {forwardMsg && conversation && (
        <ForwardSheet
          message={forwardMsg}
          currentConversationId={conversation.id}
          onClose={() => setForwardMsg(null)}
          onDone={(t) => {
            setForwardMsg(null);
            setToast(t);
            setTimeout(() => setToast(null), 2000);
          }}
        />
      )}
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-28 z-50 flex justify-center">
          <span className="rounded-full bg-gray-900/85 px-4 py-2 text-sm text-white">{toast}</span>
        </div>
      )}

      {stickerOpen &&
        (conversation?.channel === "line" ? (
          <StickerPicker sending={sending} onPick={sendSticker} onPickShop={sendShopSticker} onClose={() => setStickerOpen(false)} />
        ) : (
          <ShopStickerPicker
            sending={sending}
            canManage={!!me && isOwner(me)}
            onPick={sendShopSticker}
            onClose={() => setStickerOpen(false)}
          />
        ))}

      {/* ยืนยันก่อนส่งไฟล์ PDF */}
      {pendingFile && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={() => !sending && setPendingFile(null)}>
          <div className="w-full max-w-md rounded-t-3xl bg-white p-5 pb-8" onClick={(e) => e.stopPropagation()}>
            <p className="mb-3 text-center text-sm text-gray-500">ส่งไฟล์ให้ {conversation?.display_name || "ลูกค้า"}</p>
            <div className="mb-3 flex items-center gap-3 rounded-2xl bg-gray-50 p-3 ring-1 ring-gray-200">
              <span className="text-3xl" aria-hidden>📄</span>
              <div className="min-w-0">
                <p className="break-all text-sm font-medium text-gray-900">{pendingFile.name}</p>
                <p className="text-xs text-gray-500">{(pendingFile.size / 1024 / 1024).toFixed(1)} MB</p>
              </div>
            </div>
            {conversation?.channel === "line" && (
              <p className="mb-3 text-xs text-gray-500">LINE ไม่ให้ OA ส่งไฟล์โดยตรง ลูกค้าจะได้รับเป็นลิงก์สำหรับเปิดไฟล์</p>
            )}
            {error && <p className="mb-3 text-center text-sm text-red-600">{error}</p>}
            <div className="flex gap-2">
              <button
                onClick={() => setPendingFile(null)}
                disabled={sending}
                className="flex-1 rounded-2xl bg-gray-100 py-3 text-sm font-semibold text-gray-700 disabled:opacity-50"
              >
                ยกเลิก
              </button>
              <button
                onClick={sendFile}
                disabled={sending}
                className="flex flex-1 items-center justify-center gap-2 rounded-2xl bg-brand-navy py-3 text-sm font-semibold text-white disabled:opacity-60"
              >
                <SendIcon className="h-4 w-4" />
                {sending ? "กำลังส่ง..." : "ส่งไฟล์"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ดูรูปก่อนส่ง */}
      {pending.length > 0 && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black">
          <div className="flex items-center justify-between p-4 text-white">
            <button onClick={cancelImage} disabled={sending} className="text-sm disabled:opacity-50">
              ยกเลิก
            </button>
            <span className="text-sm text-white/70">ส่งรูปให้ {conversation?.display_name || "ลูกค้า"}</span>
            <span className="w-10" />
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-4">
            {pending.length === 1 ? (
              <img src={pending[0].previewUrl} alt="รูปที่จะส่ง" className="max-h-full max-w-full rounded-xl object-contain" />
            ) : (
              <div className="grid max-h-full w-full max-w-md grid-cols-3 gap-2 overflow-y-auto">
                {pending.map((p, i) => (
                  <div key={p.previewUrl} className="relative aspect-square">
                    <img src={p.previewUrl} alt={`รูปที่ ${i + 1}`} className="h-full w-full rounded-lg object-cover" />
                    {!sending && (
                      <button
                        type="button"
                        onClick={() => removePending(i)}
                        aria-label={`เอารูปที่ ${i + 1} ออก`}
                        className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-sm leading-none text-white"
                      >
                        ×
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
          {error && <p className="px-6 pb-2 text-center text-sm text-red-300">{error}</p>}
          <div className="p-4 pb-8">
            <button
              onClick={sendImage}
              disabled={sending}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-3.5 text-sm font-semibold text-brand-navy disabled:opacity-60"
            >
              <SendIcon className="h-4 w-4" />
              {sending
                ? "กำลังส่ง..."
                : pending.length === 1
                  ? `ส่งรูป (${(pending[0].blob.size / 1024 / 1024).toFixed(1)} MB)`
                  : `ส่ง ${pending.length} รูป`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const MAX_PDF_BYTES = 3 * 1024 * 1024;
const MAX_IMAGES = 10;

// ตอบกลับแบบอ้างอิงได้ไหม: LINE ต้องมี quoteToken (ข้อความที่ลูกค้าส่งหลังอัปเดตนี้), Facebook ใช้ id ข้อความได้เลย
function canQuote(m: ChatMessage, channel?: string) {
  if (m.direction === "system") return false;
  if (channel === "line") return Boolean(m.meta?.quoteToken); // ข้อความเรา: เฉพาะที่ส่งหลัง 7 ธ.ค. 69 (มี quoteToken)
  return Boolean(m.has_external);
}

// กดกล่องอ้างอิง → เลื่อนไปข้อความต้นทาง แล้วไฮไลต์สั้นๆ
function jumpToMessage(id: number) {
  const el = document.getElementById(`msg-${id}`);
  if (!el) {
    window.alert("ข้อความต้นทางเก่ามาก ไม่ได้แสดงในหน้านี้");
    return;
  }
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.add("bg-amber-100");
  setTimeout(() => el.classList.remove("bg-amber-100"), 1500);
}

function MessageBubble({
  m,
  quoted,
  read,
  customerName,
  pageName,
  onReply,
  onLongPress,
  onOpenMedia,
}: {
  m: ChatMessage;
  quoted?: ChatMessage;
  read?: boolean;
  customerName: string;
  pageName: string;
  onReply?: () => void;
  onLongPress?: (rect: DOMRect) => void;
  onOpenMedia: () => void;
}) {
  const time = new Date(m.created_at).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // มือถือ: กดค้าง 0.5 วิ = แถบเมนูเล็ก ตอบกลับ / คัดลอก ลอยเหนือข้อความ
  const touchHandlers = onLongPress
    ? {
        onTouchStart: (e: React.TouchEvent<HTMLDivElement>) => {
          const el = e.currentTarget;
          pressTimer.current = setTimeout(() => {
            navigator.vibrate?.(15);
            onLongPress(el.getBoundingClientRect());
          }, 500);
        },
        onTouchEnd: () => pressTimer.current && clearTimeout(pressTimer.current),
        onTouchMove: () => pressTimer.current && clearTimeout(pressTimer.current),
      }
    : {};

  const note = metaNoteText(m);
  if (note) {
    return (
      <div className="my-2 flex justify-center">
        <span className="text-center text-[12px] text-gray-400">
          · Meta: {note} · {time} ·
        </span>
      </div>
    );
  }
  if (m.direction === "system") {
    return (
      <div className="my-3 flex justify-center">
        <span className="rounded-full bg-gray-200/70 px-3 py-1 text-center text-[13px] text-gray-500">{m.text}</span>
      </div>
    );
  }

  const out = m.direction === "out";
  const bare = isBareMedia(m);
  const quote = m.meta?.replyTo;
  const replyButton = onReply && (
    <button
      type="button"
      onClick={onReply}
      aria-label="ตอบกลับ"
      title="ตอบกลับ"
      className="mb-0.5 hidden h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-gray-400 hover:bg-gray-200 group-hover:flex"
    >
      ↩
    </button>
  );
  return (
    <div className={`group mb-1.5 flex items-end gap-1.5 ${out ? "justify-end" : "justify-start"}`}>
      {out && replyButton}
      {out && (
        <span className="mb-0.5 text-right text-[12px] leading-tight text-gray-400">
          {read && <span className="block text-brand-navy/70">อ่านแล้ว</span>}
          {time}
        </span>
      )}
      <div
        className="max-w-[78%] [-webkit-touch-callout:none] select-none md:select-text"
        // คอม: คลิกขวาที่ข้อความ = แถบเมนู ตอบกลับ / คัดลอก (มือถือบางรุ่นก็ส่ง contextmenu ตอนกดค้าง)
        onContextMenu={(e) => {
          if (!onLongPress) return;
          e.preventDefault();
          if (pressTimer.current) clearTimeout(pressTimer.current);
          onLongPress(e.currentTarget.getBoundingClientRect());
        }}
        {...touchHandlers}
      >
        {quote && bare && <QuoteBox quote={quote} quoted={quoted} out={out} onBubble={false} customerName={customerName} pageName={pageName} />}
        {bare ? (
          <MessageContent m={m} out={out} onOpenMedia={onOpenMedia} />
        ) : (
          <div
            className={`whitespace-pre-wrap break-words px-3.5 py-2 text-[17px] leading-relaxed ${
              out ? "rounded-2xl rounded-br-md bg-brand-navy text-white" : "rounded-2xl rounded-bl-md bg-white text-gray-900 shadow-sm ring-1 ring-gray-100"
            }`}
          >
            {quote && <QuoteBox quote={quote} quoted={quoted} out={out} onBubble customerName={customerName} pageName={pageName} />}
            <MessageContent m={m} out={out} onOpenMedia={onOpenMedia} />
          </div>
        )}
        {out && m.staff_name && <div className="mt-0.5 text-right text-[12px] text-gray-400">{m.staff_name}</div>}
        {out && !m.staff_name && m.meta?.auto && <div className="mt-0.5 text-right text-[12px] text-gray-400">🤖 ตอบอัตโนมัติ</div>}
      </div>
      {!out && <span className="mb-0.5 text-[12px] text-gray-400">{time}</span>}
      {!out && replyButton}
    </div>
  );
}

// กล่อง "ตอบกลับ" แบบ LINE: ชื่อคน + ข้อความต้นทาง (หรือชนิด เช่น รูปภาพ) + รูปย่อ — กดเพื่อเลื่อนไปดูข้อความต้นทาง
function QuoteBox({
  quote,
  quoted,
  out,
  onBubble,
  customerName,
  pageName,
}: {
  quote: NonNullable<NonNullable<ChatMessage["meta"]>["replyTo"]>;
  quoted?: ChatMessage;
  out: boolean;
  onBubble: boolean; // อยู่ในกรอบข้อความ (true) หรือแยกอยู่เหนือรูป/สติกเกอร์ (false)
  customerName: string;
  pageName: string;
}) {
  const name = quote.direction === "in" ? customerName : quoted?.staff_name || pageName;
  const type = quoted?.message_type || quote.type;
  const label = type === "text" || !TYPE_LABELS[type] ? quote.text || "[ข้อความ]" : TYPE_LABELS[type];
  const thumb = quoted ? thumbUrl(quoted) : null;
  const tone = onBubble
    ? out
      ? "bg-white/15 text-white"
      : "bg-gray-100 text-gray-800"
    : out
      ? "ml-auto bg-brand-navy/10 text-gray-800"
      : "bg-white text-gray-800 ring-1 ring-gray-100";
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        jumpToMessage(quote.id);
      }}
      title="กดเพื่อดูข้อความต้นทาง"
      className={`flex w-full min-w-[160px] max-w-[260px] items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:brightness-95 ${tone} ${onBubble ? "-mx-1 mb-1.5" : "mb-1"}`}
    >
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold leading-snug">{name}</div>
        <div className={`truncate text-[13px] leading-snug ${onBubble && out ? "text-white/75" : "text-gray-500"}`}>{label}</div>
      </div>
      {thumb && <img src={thumb} alt="" loading="lazy" className={`h-10 w-10 flex-shrink-0 rounded-md ${type === "image" && !quoted?.meta?.shopStickerId ? "object-cover" : "object-contain"}`} />}
    </button>
  );
}

function DateDivider({ iso }: { iso: string }) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const label =
    d.toDateString() === today.toDateString()
      ? "วันนี้"
      : d.toDateString() === yesterday.toDateString()
        ? "เมื่อวาน"
        : d.toLocaleDateString("th-TH", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  return (
    <div className="my-4 flex items-center gap-3">
      <span className="h-px flex-1 bg-gray-200" />
      <span className="text-[13px] font-medium text-gray-400">{label}</span>
      <span className="h-px flex-1 bg-gray-200" />
    </div>
  );
}

function HeaderButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex h-10 w-10 items-center justify-center rounded-full text-gray-600 active:bg-gray-100 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function MenuItem({ onClick, danger, children }: { onClick: () => void; danger?: boolean; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={`block w-full px-4 py-3 text-left text-sm active:bg-gray-50 ${danger ? "text-brand-red" : "text-gray-700"}`}>
      {children}
    </button>
  );
}

// การ์ด/เทมเพลตที่ไม่มีชื่อหรือลิงก์ (Messenger ไม่ส่งรายละเอียดมา) — แสดงเป็นบรรทัดสีเทาแทนกล่อง "[template]"
function isBlankCard(m: ChatMessage) {
  return m.message_type === "template" && !m.meta?.title && !m.meta?.url;
}
