import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, Navigate, useMatch } from "react-router-dom";
import { api } from "../../lib/api";
import { type AssigneeCount,
  CHANNEL_COLORS,
  CHANNEL_SHORT,
  EMPTY_FILTERS,
  countActiveFilters,
  formatChatTime, formatDeposit,
  type ChatAccount,
  type ChatChannel,
  type ChatCounts,
  type ChatFilters,
  type Conversation,
} from "../../lib/chat";
import { BookmarkIcon, FilterIcon, SearchIcon, UserIcon } from "../../components/icons";
import { useAuth } from "../../context/AuthContext";
import { can, isOwner } from "../../lib/permissions";
import FilterSheet from "./FilterSheet";
import AssigneeList from "./AssigneeList";
import { FULL_RELOAD_MS, subscribeChatPulse } from "../../lib/chatPulse";
import TypingDots from "./TypingDots";
import { useIsDesktop } from "../../lib/useMediaQuery";

type View = "mine" | "all" | "deposit" | "closed";

// มือถือ: รายชื่อกับห้องแชทเป็นคนละหน้า — จำรายการไว้ตอนกดเข้าห้อง กดกลับมาจะได้อยู่ตำแหน่งเดิม
type Saved = {
  staffId?: number;
  at: number;
  scrollTop: number;
  view: View;
  filters: ChatFilters;
  search: string;
  conversations: Conversation[];
  counts: ChatCounts | null;
  byAssignee: AssigneeCount[];
  unassignedCount: { count: number; pending: number } | null;
  orderedAt: number;
};
let saved: Saved | null = null;
const LIST_GAP_MS = 10000; // โหลดรายชื่อทั้งชุดถี่สุดทุก 10 วินาที แม้ข้อความเข้ารัวๆ
const SAVED_MAX_AGE = 30 * 60 * 1000;
const TOP_ZONE = 8; // เลื่อนไม่เกินนี้ (px) ถือว่าอยู่บนสุด

// เวลาของข้อความล่าสุดในรายการ — ลูกค้าที่ทักหลังเวลานี้ = "ข้อความใหม่"
const newestAt = (list: Conversation[]) => Math.max(0, ...list.map((c) => new Date(c.last_message_at ?? 0).getTime()));

export default function ChatListPage() {
  const { staff } = useAuth();
  const canReply = can(staff, "chat.reply");
  const desktop = useIsDesktop();
  const openId = Number(useMatch("/chat/:id")?.params.id) || null; // ห้องที่เปิดอยู่ด้านขวา (คอม)
  const [restored] = useState(() => (saved && !desktop && saved.staffId === staff?.id && Date.now() - saved.at < SAVED_MAX_AGE ? saved : null));
  const [view, setView] = useState<View>(restored?.view ?? "all");
  const [filters, setFilters] = useState<ChatFilters>(restored?.filters ?? EMPTY_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(!!restored?.search);
  const [search, setSearch] = useState(restored?.search ?? "");
  const [debounced, setDebounced] = useState(restored?.search.trim() ?? "");

  const [conversations, setConversations] = useState<Conversation[] | null>(restored?.conversations ?? null);
  const [counts, setCounts] = useState<ChatCounts | null>(restored?.counts ?? null);
  const [error, setError] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [accounts, setAccounts] = useState<ChatAccount[]>([]);
  const [byAssignee, setByAssignee] = useState<AssigneeCount[]>(restored?.byAssignee ?? []);
  const [typing, setTyping] = useState<Record<number, string>>({}); // ห้องที่คนอื่นในทีมกำลังพิมพ์ตอบ
  const [unassignedCount, setUnassignedCount] = useState<{ count: number; pending: number } | null>(restored?.unassignedCount ?? null);
  const [assigneeOpen, setAssigneeOpen] = useState(false);

  // ลำดับรายชื่อ "อยู่กับที่" ระหว่างไล่ตอบ (เลื่อนลงมาแล้ว / เปิดห้องแชทอยู่) — เฉพาะหน้าจอของคนนั้น
  // เรียงใหม่เมื่อ: กดปุ่มข้อความใหม่ / เลื่อนกลับขึ้นบนสุด / กดแท็บ / เปลี่ยนตัวกรอง
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<Conversation[]>(restored?.conversations ?? []);
  const orderedAt = useRef(restored?.orderedAt ?? 0);
  const pinned = useRef(!!restored); // เพิ่งกลับจากห้องแชท (มือถือ)
  const keepFirstLoad = useRef(!!restored);
  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  const reloadRef = useRef<(resort: boolean) => void>(() => {});
  const [newCount, setNewCount] = useState(0);
  // ตัวที่เลื่อนจริง: คอม = กล่องรายชื่อด้านซ้าย / มือถือ = ทั้งหน้า
  const scroller = () => rootRef.current?.closest<HTMLElement>("[data-chat-list-scroll]") ?? (document.scrollingElement as HTMLElement | null);

  useLayoutEffect(() => {
    saved = null;
    const el = scroller();
    if (!el) return;
    if (restored) el.scrollTop = restored.scrollTop;
    let away = el.scrollTop > TOP_ZONE;
    const onScroll = () => {
      const now = el.scrollTop > TOP_ZONE;
      if (away && !now) reloadRef.current(true);
      away = now;
    };
    const target = el === document.scrollingElement ? window : el;
    target.addEventListener("scroll", onScroll, { passive: true });
    return () => target.removeEventListener("scroll", onScroll);
  }, [restored]);

  function resort() {
    const el = scroller();
    if (el && el.scrollTop > TOP_ZONE) el.scrollTop = 0; // ถึงบนสุดแล้วตัวจับการเลื่อนด้านบนจะเรียงใหม่ให้
    else reloadRef.current(true);
  }

  function rememberPlace() {
    if (desktop) return;
    saved = {
      staffId: staff?.id, at: Date.now(), scrollTop: scroller()?.scrollTop ?? 0,
      view, filters, search, conversations: listRef.current, counts, byAssignee, unassignedCount, orderedAt: orderedAt.current,
    };
  }

  useEffect(() => {
    api.get<{ ok: true; tags: string[] }>("/chat/tags").then((d) => setTags(d.tags)).catch(() => {});
    api.get<{ ok: true; accounts: ChatAccount[] }>("/chat/accounts").then((d) => setAccounts(d.accounts)).catch(() => {});
  }, []);

  // รอให้พิมพ์เสร็จก่อนค้นหา (ไม่ยิงทุกตัวอักษร)
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 350);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    const p = new URLSearchParams({ view });
    if (filters.read) p.set("read", filters.read);
    if (filters.replied) p.set("replied", filters.replied);
    if (filters.sort === "old") p.set("sort", "old");
    if (filters.tag) p.set("tag", filters.tag);
    if (filters.account) p.set("account", filters.account);
    if (filters.followed) p.set("followed", "1");
    if (filters.unassigned) p.set("filter", "unassigned");
    if (filters.spam) p.set("spam", "1");
    if (filters.assignees.length) p.set("assignees", filters.assignees.join(","));
    if (debounced) p.set("q", debounced);

    let stopped = false;
    let latest = 0;
    let version: string | null = null; // เวอร์ชันของรายชื่อที่โชว์อยู่
    let loadedAt = 0;
    // resort = เรียงใหม่ตามเวลา; ไม่ใช่ = ถ้ากำลังไล่ตอบอยู่ อัปเดตข้อมูลแต่ไม่ขยับลำดับ
    function load(resort = false) {
      const request = ++latest;
      loadedAt = Date.now();
      const shown = listRef.current;
      const hold = () => !resort && shown.length > 0 && (pinned.current || openIdRef.current !== null || (scroller()?.scrollTop ?? 0) > TOP_ZONE);
      if (resort) pinned.current = false;
      // ขอข้อมูลของคนที่โชว์อยู่มาด้วย แม้หลุดจากรายการแล้ว (เช่น เพิ่งปิดทิกเก็ต)
      const keep = hold() ? `&keep=${shown.map((c) => c.id).join(",")}` : "";
      api
        .get<{
          ok: true;
          version: string;
          conversations: Conversation[];
          kept?: Conversation[];
          counts: ChatCounts;
          byAssignee?: AssigneeCount[];
          unassignedCount?: { count: number; pending: number } | null;
          typing?: Record<number, string>;
        }>(`/chat/conversations?${p}${keep}`)
        .then((d) => {
          if (stopped || request !== latest) return;
          version = d.version;
          if (keep && hold()) {
            const fresh = new Map([...d.conversations, ...(d.kept ?? [])].map((c) => [c.id, c]));
            listRef.current = shown.flatMap((c) => fresh.get(c.id) ?? []);
            setNewCount(
              d.conversations.filter(
                (c) => c.unread_count > 0 && c.id !== openIdRef.current && new Date(c.last_inbound_at ?? 0).getTime() > orderedAt.current
              ).length
            );
          } else {
            listRef.current = d.conversations;
            orderedAt.current = newestAt(d.conversations);
            setNewCount(0);
          }
          setConversations(listRef.current);
          setCounts(d.counts);
          setByAssignee(d.byAssignee ?? []);
          setUnassignedCount(d.unassignedCount ?? null);
          setTyping(d.typing ?? {});
          setError(null);
        })
        .catch(() => {
          if (!stopped && request === latest) setError("โหลดรายการแชทไม่สำเร็จ");
        });
    }
    reloadRef.current = load;
    if (keepFirstLoad.current) load();
    else {
      const el = scroller();
      if (el) el.scrollTop = 0;
      load(true);
    }
    keepFirstLoad.current = false;
    const stopPolling = subscribeChatPulse({
      fast: true,
      onPulse: (p) => {
        if (!p) return setError("โหลดรายการแชทไม่สำเร็จ");
        setTyping(p.typing);
        const age = Date.now() - loadedAt;
        if ((p.list !== version && age >= LIST_GAP_MS) || age >= FULL_RELOAD_MS) load();
        else if (version) setError(null);
      },
    });
    return () => {
      stopped = true;
      stopPolling();
    };
  }, [view, filters, debounced]);

  if (staff && !can(staff, "chat.view")) return <Navigate to="/" replace />;

  const activeFilters = countActiveFilters(filters);
  // ข้อความบนปุ่มผู้ดูแล
  const assigneeLabel = filters.unassigned
    ? "ยังไม่มีคนดูแล"
    : filters.assignees.length === 1
      ? (() => {
          const a = byAssignee.find((x) => x.id === filters.assignees[0]);
          return a ? `${a.name} (${a.count})` : "1 คน";
        })()
      : filters.assignees.length > 1
        ? `${filters.assignees.length} คน`
        : "";
  const tabs: { value: View; label: string; count?: number }[] = [
    ...(canReply ? [{ value: "mine" as View, label: "ของฉัน", count: counts?.mine }] : []),
    { value: "all", label: "ทั้งหมด", count: counts?.open },
    { value: "deposit", label: "มัดจำ", count: counts?.deposit },
    { value: "closed", label: "ปิดแล้ว" },
  ];

  return (
    <div ref={rootRef} className="-mx-4 -mt-5">
      {/* หัวหน้า: ชื่อ + ค้นหา + ตัวกรอง */}
      {/* -top-5 ชดเชย padding ของ <main> เพื่อไม่ให้แถบนี้ทับรายการด้านล่าง */}
      <div className="sticky -top-5 z-10 bg-gray-50/95 px-4 pb-3 pt-4 backdrop-blur">
        <div className="flex items-center gap-2">
          <h1 className="flex-1 text-2xl font-semibold tracking-tight text-gray-900">แชท</h1>
          {can(staff, "reports.view") && (
            <Link
              to="/chat/report"
              className="flex h-10 items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-medium text-gray-700 shadow-sm ring-1 ring-gray-200"
            >
              <span aria-hidden>📈</span>ยอดขาย
            </Link>
          )}
          <IconButton label="ค้นหา" active={searchOpen || !!search} onClick={() => setSearchOpen((v) => !v)}>
            <SearchIcon className="h-5 w-5" />
          </IconButton>
          <IconButton label="ตัวกรอง" active={activeFilters > 0} onClick={() => setFilterOpen(true)}>
            <FilterIcon className="h-5 w-5" />
            {activeFilters > 0 && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-red px-1 text-[12px] font-semibold text-white">
                {activeFilters}
              </span>
            )}
          </IconButton>
        </div>

        {searchOpen && (
          <div className="relative mt-3">
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ค้นหาชื่อลูกค้า หรือข้อความ"
              className="w-full rounded-2xl border-0 bg-white py-2.5 pl-10 pr-9 text-sm shadow-sm ring-1 ring-gray-200 focus:outline-none focus:ring-2 focus:ring-brand-navy/40"
            />
            {search && (
              <button
                onClick={() => setSearch("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-lg leading-none text-gray-400"
                aria-label="ล้างคำค้น"
              >
                ×
              </button>
            )}
          </div>
        )}

        <div className="mt-3 flex gap-1 rounded-2xl bg-gray-200/70 p-1">
          {tabs.map((t) => (
            <button
              key={t.value}
              onClick={() => (t.value === view ? resort() : setView(t.value))}
              className={`flex flex-auto items-center justify-center gap-1 whitespace-nowrap rounded-xl px-1 py-2 text-sm font-medium transition ${
                view === t.value ? "bg-white text-brand-navy shadow-sm" : "text-gray-500"
              }`}
            >
              {t.label}
              {t.count !== undefined && (
                <span
                  className={`rounded-full px-1.5 text-[13px] ${view === t.value ? "bg-brand-navy text-white" : "bg-gray-300/80 text-gray-600"}`}
                >
                  {t.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* ปุ่มเลือกผู้ดูแล (เจ้าของ / แอดมิน / ผู้ช่วยแอดมิน) — กดแล้วเปิดรายชื่อพร้อมค้นหา */}
        {byAssignee.length > 0 && (
          <div className="mt-2 flex items-center gap-2 text-sm">
            <span className="text-xs text-gray-400">ผู้ดูแล:</span>
            <button
              onClick={() => setAssigneeOpen(true)}
              className={`flex min-w-0 items-center gap-1 rounded-full px-3 py-1 ${
                assigneeLabel ? "bg-brand-navy text-white" : "bg-white text-gray-700 ring-1 ring-gray-200"
              }`}
            >
              <span className="truncate">{assigneeLabel || "ทุกคน"}</span>
              <span aria-hidden>▾</span>
            </button>
            {assigneeLabel && (
              <button
                onClick={() => setFilters({ ...filters, assignees: [], unassigned: false })}
                aria-label="ดูทุกคน"
                className="px-1 text-lg leading-none text-gray-400"
              >
                ×
              </button>
            )}
          </div>
        )}

        {filters.spam && (
          <div className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">กำลังดูแชทที่ทำเครื่องหมายว่าสแปม</div>
        )}

        {/* คอม: ลอยใต้แถบหัว ทับรายการ (ไม่ดันรายการให้ขยับ) */}
        {desktop && newCount > 0 && <NewMessagesButton count={newCount} onClick={resort} className="absolute top-full mt-1" />}
      </div>

      {/* มือถือ: แถบหัวเลื่อนหายไปกับหน้า ปุ่มจึงค้างบนจอแทน */}
      {!desktop && newCount > 0 && <NewMessagesButton count={newCount} onClick={resort} className="fixed top-3 z-20" />}

      {isOwner(staff) && accounts.length === 0 && (
        <Link to="/chat/accounts" className="mx-4 mb-3 block rounded-2xl bg-brand-navy/5 p-4 text-sm text-brand-navy">
          ยังไม่ได้เชื่อมบัญชี LINE / เพจ / IG — แตะที่นี่เพื่อเพิ่ม
        </Link>
      )}
      {error && <p className="px-4 text-sm text-brand-red">{error}</p>}

      {conversations && conversations.length === 0 && (
        <EmptyState view={view} filtered={activeFilters > 0 || !!debounced} />
      )}

      <div className="divide-y divide-gray-100 bg-white">
        {conversations?.map((c) => (
          <ConversationRow
            key={c.id}
            c={c}
            typing={typing[c.id]}
            selected={c.id === openId}
            justClosed={c.status === "closed" && (view === "all" || view === "mine")}
            onOpen={rememberPlace}
          />
        ))}
      </div>

      {assigneeOpen && (
        <div className="fixed inset-0 z-40 flex items-end justify-center">
          <div className="absolute inset-0 bg-black/30" onClick={() => setAssigneeOpen(false)} />
          <div className="relative flex max-h-[80vh] w-full max-w-md flex-col rounded-t-3xl bg-white px-5 pb-6 pt-3 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-semibold text-gray-900">เลือกผู้ดูแล</span>
              <button onClick={() => setAssigneeOpen(false)} className="text-sm text-gray-500">
                ปิด
              </button>
            </div>
            <div className="min-h-0 overflow-y-auto">
              <AssigneeList
                items={byAssignee}
                unassigned={unassignedCount}
                isSelected={(c) =>
                  c === "all"
                    ? filters.assignees.length === 0 && !filters.unassigned
                    : c === "unassigned"
                      ? filters.unassigned
                      : filters.assignees.length === 1 && filters.assignees[0] === c
                }
                onPick={(c) => {
                  if (c === "all") setFilters({ ...filters, assignees: [], unassigned: false });
                  else if (c === "unassigned") setFilters({ ...filters, assignees: [], unassigned: true });
                  else setFilters({ ...filters, assignees: [c], unassigned: false });
                  setAssigneeOpen(false);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {filterOpen && (
        <FilterSheet
          value={filters}
          assignees={byAssignee}
          unassignedCount={unassignedCount}
          tags={tags}
          accounts={accounts}
          canSeeUnassigned={can(staff, "chat.seeUnassigned")}
          onApply={(f) => {
            setFilters(f);
            setFilterOpen(false);
          }}
          onClose={() => setFilterOpen(false)}
        />
      )}
    </div>
  );
}

function NewMessagesButton({ count, onClick, className }: { count: number; onClick: () => void; className: string }) {
  return (
    <button
      onClick={onClick}
      className={`left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-brand-red px-4 py-2 text-sm font-semibold text-white shadow-lg ${className}`}
    >
      ↑ มีข้อความใหม่ {count} แชท
    </button>
  );
}

function ConversationRow({
  c,
  typing,
  selected,
  justClosed,
  onOpen,
}: {
  c: Conversation;
  typing?: string;
  selected: boolean; // ห้องที่เปิดอยู่
  justClosed: boolean; // ปิดทิกเก็ตแล้ว รอหายไปตอนเรียงใหม่
  onOpen: () => void;
}) {
  const unread = c.unread_count > 0;
  return (
    <Link
      to={`/chat/${c.id}`}
      onClick={onOpen}
      aria-current={selected ? "page" : undefined}
      className={`flex gap-3 px-4 py-3.5 transition ${selected ? "bg-brand-navy/8 shadow-[inset_4px_0_0_var(--color-brand-navy)]" : "active:bg-gray-50"} ${justClosed ? "opacity-50" : ""}`}
    >
      <Avatar url={c.picture_url} channel={c.channel} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className={`truncate text-[17px] ${unread ? "font-semibold text-gray-900" : "font-medium text-gray-800"}`}>
            {c.display_name || "ลูกค้า"}
          </span>
          {c.followed && <BookmarkIcon filled className="h-3.5 w-3.5 flex-shrink-0 text-amber-500" />}
          <span className={`ml-auto flex-shrink-0 text-xs ${unread ? "font-medium text-brand-red" : "text-gray-400"}`}>
            {formatChatTime(c.last_message_at)}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2">
          {typing ? (
            <p className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-brand-navy">
              <TypingDots />
              <span className="truncate">{typing} กำลังตอบ</span>
            </p>
          ) : (
            <p className={`min-w-0 flex-1 truncate text-sm ${unread ? "text-gray-800" : "text-gray-500"}`}>
              {c.last_message_direction === "out" && <span className="text-gray-400">คุณ: </span>}
              {c.last_message_preview}
            </p>
          )}
          {unread && (
            <span className="flex h-5 min-w-5 flex-shrink-0 items-center justify-center rounded-full bg-brand-red px-1.5 text-[13px] font-semibold text-white">
              {c.unread_count > 99 ? "99+" : c.unread_count}
            </span>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Pill tone={c.assigned_staff_name ? "navy" : "gray"}>
            <UserIcon className="h-3 w-3" />
            {c.assigned_staff_name ?? "ยังไม่มีคนดูแล"}
          </Pill>
          {justClosed && <Pill tone="gray">ปิดแล้ว</Pill>}
          {c.deposit_amount !== null && <Pill tone="green">{formatDeposit(c)}</Pill>}
          {c.last_message_direction === "in" && c.status === "open" && <Pill tone="amber">รอตอบ</Pill>}
          {c.account_name && <Pill tone="gray">{c.account_name}</Pill>}
          {c.tags.slice(0, 2).map((t) => (
            <Pill key={t} tone="blue">
              {t}
            </Pill>
          ))}
          {c.tags.length > 2 && <Pill tone="gray">+{c.tags.length - 2}</Pill>}
        </div>
      </div>
    </Link>
  );
}

function Pill({ tone, children }: { tone: "navy" | "gray" | "blue" | "amber" | "green"; children: React.ReactNode }) {
  const tones = {
    navy: "bg-brand-navy/8 text-brand-navy ring-brand-navy/15",
    gray: "bg-gray-50 text-gray-500 ring-gray-200",
    blue: "bg-sky-50 text-sky-700 ring-sky-200",
    green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    amber: "bg-amber-50 text-amber-700 ring-amber-200",
  };
  return (
    <span className={`inline-flex max-w-[11rem] items-center gap-1 truncate rounded-full px-2 py-0.5 text-[13px] font-medium ring-1 ring-inset ${tones[tone]}`}>
      {children}
    </span>
  );
}

function IconButton({
  label,
  active,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className={`relative flex h-10 w-10 items-center justify-center rounded-full transition ${
        active ? "bg-brand-navy text-white" : "bg-white text-gray-700 shadow-sm ring-1 ring-gray-200"
      }`}
    >
      {children}
    </button>
  );
}

function EmptyState({ view, filtered }: { view: View; filtered: boolean }) {
  const text = filtered
    ? "ไม่พบแชทที่ตรงกับตัวกรอง"
    : view === "mine"
      ? "ยังไม่มีแชทที่คุณดูแล — เยี่ยมมาก!"
      : view === "deposit"
        ? "ยังไม่มีลูกค้ามัดจำ — เปิดแชทลูกค้าแล้วกด \"บันทึกมัดจำ\""
      : view === "closed"
        ? "ยังไม่มีทิกเก็ตที่ปิดแล้ว"
        : "ทุกแชทจัดการเรียบร้อย ✨";
  return (
    <div className="flex flex-col items-center px-8 py-16 text-center">
      <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-white text-2xl shadow-sm ring-1 ring-gray-100">💬</div>
      <p className="text-sm text-gray-500">{text}</p>
    </div>
  );
}

export function Avatar({ url, channel, size = "h-12 w-12" }: { url: string | null; channel?: ChatChannel; size?: string }) {
  return (
    <div className={`relative ${size} flex-shrink-0`}>
      {url ? (
        <img src={url} alt="" className="h-full w-full rounded-full object-cover ring-1 ring-gray-100" />
      ) : (
        <div className="flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br from-gray-100 to-gray-200 text-gray-400">
          <UserIcon className="h-1/2 w-1/2" />
        </div>
      )}
      {channel && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[9px] font-bold ring-2 ring-white ${CHANNEL_COLORS[channel]}`}
        >
          {CHANNEL_SHORT[channel]}
        </span>
      )}
    </div>
  );
}
