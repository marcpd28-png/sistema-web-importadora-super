"use client";

import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { VoicePlayer } from "./VoicePlayer";
import { TagButton, CoachButton } from "./InboxBotActions";
import { messengerTurn, socialAttachmentKind, type SocialChannel, type SocialMessage } from "@/lib/social-inbox";
import { mergeMessengerPreview, mergeSocialHistory, precedingQuestions } from "@/lib/inbox-history-client";
import { ArrowLeft, RefreshCw, MessageCircle, MessageSquareText } from "lucide-react";
import { DeliveryReceipt } from "./DeliveryReceipt";
import { MessageAuthor } from "./MessageAuthor";
import { SocialImageAttachment } from "./SocialImageAttachment";
import { ChatTimeline } from "./ChatTimeline";
import { HISTORY_WINDOW_SIZE } from "@/lib/history-window";
import {QuoteTask} from "./QuoteTask";
import {ChatPaymentReview} from "./WebPaymentReview";
import { MessageInput } from "./MessageInput";
import { TransferMenu } from "./TransferMenu";
import {AdvisorCatalog} from "./AdvisorCatalog";
import {MessengerCustomerPanel} from "./MessengerCustomerPanel";
import {socialControl} from "@/app/admin/mensajes/social-control";
import {SalesBadge,ChatBrief} from "./SalesBrief";
import {salesCue,type SalesBrief} from "@/lib/sales-brief";
import { DeskControl, DeskSidePanel } from "./DeskControls";
import { AdvisorTools, type AdvisorChatTools } from "./AdvisorTools";
import { MobileCategoryCatalog, MobileChatTools } from "./MobileChatTools";
import { useAdminMobile } from "@/components/admin/use-admin-mobile";
import { DynamicAvatar } from "./ConversationItem";
import { AdvisorBadge } from "./AdvisorBadge";
import { DocumentAttachment } from "./DocumentAttachment";
import { isReplyOverdue, type ReplyCounts, type ReplyWait } from "@/lib/inbox-wait";
import { ReplyAdvisorFilters, ReplyBadge, ReplyFilter, replyCount, useReplyClock, WaitTime } from "./ReplyWait";
import wait from "./ReplyWait.module.css";
import styles from "./SocialInbox.module.css";
import { readInboxResponse } from "@/lib/inbox-response";
import { createInboxPoller } from "@/lib/inbox-poller";
import { createInboxSingleFlight } from "@/lib/inbox-single-flight";
import { createHistoryIntent } from "@/lib/history-intent";
import { createAdvisorHistory, likelyChats } from "@/lib/advisor-history-client";
import { createInboxDraftStore, clearInboxDrafts } from "@/lib/inbox-drafts";
import { useMobileInbox } from "./mobile-inbox-context";
import { connectInboxEvents, createInboxEventPump } from "@/lib/inbox-realtime-client";
import type { InboxInvalidation } from "@/lib/inbox-realtime-events";

const compactPanel = "(max-width: 1180px)";
function subscribePanelSize(update:()=>void){
  const mq=window.matchMedia(compactPanel);
  mq.addEventListener("change",update);
  return ()=>mq.removeEventListener("change",update);
}
type Conversation = {
  brief?:SalesBrief;
  id: string; name: string; preview: string; assignedAdvisorName?: string | null; botEnabled: boolean;
} & ReplyWait;
type Page<T> = { data: T[]; nextCursor: string | null };
type ConversationPage = Page<Conversation> & { replyCounts?: ReplyCounts };
type InboxView = "inbox" | "pending" | "unanswered" | "withoutHuman";

const TYPING_LEASE_INPUT_THROTTLE_MS = 3000;
function canAnticipate() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !document.hidden && navigator.onLine !== false && !connection?.saveData && !connection?.effectiveType?.includes("2g");
}
async function readInbox<T>(inboxReads: ReturnType<typeof createInboxSingleFlight>, url: string, fresh = false, intent?: string): Promise<T> {
  return inboxReads.run(url.replace(/&fresh=1$/, ""), async () => {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(25000),
      headers: intent ? { "X-Inbox-Intent": intent } : undefined });
    const body = await readInboxResponse(response);
    if (!response.ok) throw Object.assign(new Error(body.error || "No se pudo actualizar la bandeja."), { status: response.status });
    return body as T;
  }, fresh);
}

export function SocialInbox({
  apiBase = "/api/admin/social",
  advisors = [],
  canManageBot = true,
  canManageConnection = true,
  channel,
  configured,
  draftScope = "ephemeral",
  initialPage,
  initialChat,
}: {
  advisors?: { id: string; name: string }[];
  apiBase?: string;
  authorizationUrl?: string;
  canManageBot?: boolean;
  canManageConnection?: boolean;
  channel: SocialChannel;
  configured: boolean;
  draftScope?: string;
  initialPage?: ConversationPage;
  initialChat?: Conversation;
}) {
  const mobileInbox = useMobileInbox();
  const compactChat = useAdminMobile();
  const tools = useRef<AdvisorChatTools>(null);
  const [categoryChat, setCategoryChat] = useState<string>();
  const [suggestionChat, setSuggestionChat] = useState<string>();
  const [inboxReads] = useState(createInboxSingleFlight);
  const [drafts] = useState(() => {
    let storage: Storage | undefined;
    try { if (typeof window !== "undefined" && draftScope !== "ephemeral") storage = window.sessionStorage; } catch { /* Memory fallback. */ }
    return createInboxDraftStore(draftScope, storage);
  });
  const [realtimeReady, setRealtimeReady] = useState(false);
  const realtimeAction = useRef<(event: InboxInvalidation) => Promise<void>>(async () => {});
  const get = useCallback(<T,>(url: string, fresh = false, intent?: string) => readInbox<T>(inboxReads, url, fresh, intent), [inboxReads]);
  const title = channel === "messenger" ? "Messenger" : "TikTok";
  const base = `${apiBase}/${channel}`;
  const [conversations, setConversations] = useState<Conversation[]>(initialPage?.data ?? []);
  const [selected, setSelected] = useState<Conversation | null>(null);
  const [owned,setOwned]=useState<{id:string;mine:boolean;other:boolean;joined?:boolean}>();
  const [controlError,setControlError]=useState<{id:string;message:string}>();
  const now = useReplyClock();
  const activeRow = selected && (conversations.find(row => row.id === selected.id) ?? selected);
  const activeOverdue = activeRow ? isReplyOverdue(activeRow, now) : false;
  const updatePreview = useCallback((id: string, messages: SocialMessage[]) => {
    const { lastReplyAt, ...activity } = messengerTurn(messages);
    if (activity.needsReply == null) return;
    const update = (row: Conversation) => {
      if (row.id !== id) return row;
      // The open history may only contain the latest 50 incoming messages.
      const pendingSince = !lastReplyAt && row.needsReply && row.pendingSince && activity.pendingSince
        ? Math.min(row.pendingSince, activity.pendingSince) : activity.pendingSince;
      return mergeMessengerPreview(row, { ...row, ...activity, pendingSince });
    };
    setConversations(rows => rows.map(update));
    // Search can temporarily filter the open chat out of the list.
    setSelected(row => row && update(row));
  }, []);
  const [messages, setMessages] = useState<SocialMessage[]>([]);
  const lastTurn = messages.findLast(m => !m.systemEvent && ["incoming", "outgoing"].includes(m.messageType));
  const questions = useMemo(() => precedingQuestions(messages, m =>
    m.messageType === "incoming" && !m.deletedAt ? m.text : null), [messages]);
  const [cursor, setCursor] = useState<string | null>(initialPage?.nextCursor ?? null);
  const [messageCursor, setMessageCursor] = useState<string | null>(null);
  const pagedBack = useRef(false);
  const [search, setSearch] = useState("");
  const [keyword, setKeyword] = useState("");
  const [view, setView] = useState<InboxView>("inbox");
  const [sourceId, setSourceId] = useState("");
  const [replyCounts, setReplyCounts] = useState(initialPage?.replyCounts);
  const visibleConversations = view === "unanswered" ? conversations.filter(row => row.needsReply) :
    canManageBot||channel!=="messenger"?conversations:[...conversations].sort((a,b)=>{
      const rank=(row:Conversation)=>salesCue(row.brief,row.needsReply?row.preview:"")?.rank??9;
      return rank(a)-rank(b);
    });
  const [targetId, setTargetId] = useState("");
  const [selecting, setSelecting] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [transferring, setTransferring] = useState(false);
  const [notice, setNotice] = useState("");
  const assignmentQuery = sourceId ? "&assignedUserId=" + encodeURIComponent(sourceId) : "";
  const seededList = useRef(Boolean(initialPage));
  const listQuery = useRef<string | null>(initialPage ? "inbox\u0000" : null);
  const listVersion = useRef(0);
  const sessionEnded = useRef(false);
  const loadedPages = useRef(1);
  const listUrl = `${base}?keyword=${encodeURIComponent(keyword)}&view=${view}${assignmentQuery}`;
  const timeline = useRef<ChatTimeline<SocialMessage>>(null);
  const [olderRequest, setOlderRequest] = useState<string | null>(null);
  const messageCache = useRef(new Map<string, SocialMessage[]>());
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!initialPage);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [reactivatingBot, setReactivatingBot] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [messageLoading, setMessageLoading] = useState(false);
  const [authorizedAccounts, setAuthorizedAccounts] = useState<number | null>(null);
  const [connectedAccounts, setConnectedAccounts] = useState(0);
  const selectedId = useRef<string | null>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const narrow=useSyncExternalStore(subscribePanelSize,()=>window.matchMedia(compactPanel).matches,()=>false);
  const messageVersion = useRef(0);
  const sendLock = useRef(false);
  const sendQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingSendCount = useRef(0);
  const [historyIntent] = useState(createHistoryIntent);
  const advisorHistory = useMemo(() => base === "/api/asesor/social/messenger" && draftScope !== "ephemeral"
    ? createAdvisorHistory(base, draftScope) : null, [base, draftScope]);
  const activeId = selected?.id;
  const likely = advisorHistory ? likelyChats(visibleConversations, activeId).join(",") : "";
  useEffect(() => {
    if (!advisorHistory || !configured || !realtimeReady || !likely || selecting || !canAnticipate()) return;
    const targets = likely.split(",");
    let stopped = false;
    const idle = async () => {
      if (stopped || !canAnticipate() || sessionEnded.current || sendLock.current) return;
      const next = targets.shift();
      if (next && next !== selectedId.current) await advisorHistory.idle(next);
      if (!stopped && targets.length) timer = setTimeout(idle, 850);
    };
    // Let interactive reads win. Only a change of likely targets arms another batch.
    let timer = setTimeout(idle, 320 + Math.random() * 220);
    return () => { stopped = true; clearTimeout(timer); };
  }, [advisorHistory, configured, realtimeReady, likely, selecting, listUrl]);
  function prepareHistory(id: string, token: string) {
    if (document.hidden || sessionEnded.current || selectedId.current === id || sendLock.current ||
      messageCache.current.has(id) || inboxReads.inFlight(`${base}?conversationId=${id}`)) return;
    if (advisorHistory) {
      if (realtimeReady) void advisorHistory.read(id, "intent", token).catch(() => {});
      return;
    }
    void fetch(`${base}?conversationId=${encodeURIComponent(id)}`, {
      cache: "no-store", priority: "low", signal: AbortSignal.timeout(2000),
      headers: { "X-Inbox-Prepare": "1", "X-Inbox-Intent": token },
    }).catch(() => { /* Selection always makes its own authorized request. */ });
  }
  function anticipate(id: string, delay: number) {
    if (base !== "/api/asesor/social/messenger" || !configured || !globalThis.crypto?.randomUUID ||
      selectedId.current === id || messageCache.current.has(id) || messageLoading ||
      sending || uploading || transferring || reactivatingBot) return;
    if (!canAnticipate()) return;
    historyIntent.schedule(id, Math.min(delay, advisorHistory?.warm(id) ? 15 : 55), prepareHistory);
  }
  useEffect(() => {
    const clear = () => { historyIntent.cancel(); advisorHistory?.clear(); };
    window.addEventListener("super:inbox-logout", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      clear();
      window.removeEventListener("super:inbox-logout", clear);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [historyIntent, listUrl, selecting, advisorHistory]);
  const typingLease = useRef<{ active: boolean; conversationId: string | null; lastRenewedAt: number }>({ active: false, conversationId: null, lastRenewedAt: 0 });
  useEffect(() => { const timer = setTimeout(() => setKeyword(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  useEffect(() => {
    const logout = () => { sessionEnded.current = true; listVersion.current++; listQuery.current = null; clearInboxDrafts(); drafts.clear(); messageCache.current.clear(); messageVersion.current++; selectedId.current = null; setSelected(null); setMessages([]); setConversations([]); setReplyCounts(undefined); };
    window.addEventListener("super:inbox-logout", logout);
    return () => window.removeEventListener("super:inbox-logout", logout);
  }, [drafts]);
  useEffect(() => {
    let active = true;
    const check = async () => {
      try { const status = await get<{authorizedAccounts:number;connectedAccounts:number}>(`${base}?status=1`);
        if(active) { setAuthorizedAccounts(status.authorizedAccounts); setConnectedAccounts(status.connectedAccounts); }
      } catch { return false; /* Connection status must not block the list. */ }
    };
    const poller = createInboxPoller({ spreadMs: 1200, run: check, intervalMs: 60000, enabled: () => !document.hidden && !sessionEnded.current });
    return () => { active = false; poller.stop(); };
  },[base, get]);
  const refresh = useCallback(async (fresh = false) => {
    if (sessionEnded.current) return false;
    const version = ++listVersion.current;
    const queryKey = `${view}\u0000${keyword}${assignmentQuery}`;
    if (listQuery.current !== queryKey) loadedPages.current = 1;
    listQuery.current = queryKey;
    try {
      const current = () => !sessionEnded.current && listQuery.current === queryKey && listVersion.current === version;
      const page = await get<ConversationPage>(listUrl, fresh);
      if (!current()) return true;
      // Pending chats can leave any page after a reply or transfer. Reconcile
      // the entire visible range instead of appending stale rows from memory.
      let next = page.nextCursor;
      const data = [...page.data];
      const reconcilePages = view === "unanswered" || view === "withoutHuman" || !canManageBot;
      if (reconcilePages) {
        for (let i = 1; i < loadedPages.current && next; i++) {
          const more = await get<ConversationPage>(`${listUrl}&cursor=${encodeURIComponent(next)}`, fresh);
          if (!current()) return true;
          data.push(...more.data);
          next = more.nextCursor;
        }
      }
      setError("");
      setReplyCounts(page.replyCounts);
      const keepOlder = !reconcilePages && loadedPages.current > 1;
      setConversations(previous => {
        const known = new Map(previous.map(row => [row.id, row]));
        const rows = data.map(row => {
          const prior = known.get(row.id);
          if (!prior) return row;
          return mergeMessengerPreview(prior, row);
        });
        const latest = new Map(rows.map(c => [c.id, c]));
        if (keepOlder) {
          for (const row of previous) if (!latest.has(row.id)) latest.set(row.id, row);
        }
        return [...latest.values()];
      });
      if (!keepOlder) setCursor(next);
      return true;
    } catch (e) { if ((e as { status?: number }).status === 403) window.dispatchEvent(new Event("super:inbox-logout")); if (listQuery.current === queryKey && listVersion.current === version) setError((e as Error).message); return false; }
    finally { if (listVersion.current === version) setLoading(false); }
  }, [listUrl, keyword, view, get, canManageBot, assignmentQuery, setError, setReplyCounts, setConversations, setCursor, setLoading]);
  const latestRefresh = useRef(refresh);
  useEffect(() => { latestRefresh.current = refresh; }, [refresh]);
  useEffect(() => {
    if (seededList.current) {
      seededList.current = false;
    } else if (!document.hidden && !sessionEnded.current) {
      void refresh();
    }
  }, [refresh]);
  useEffect(() => {
    const intervalMs = realtimeReady ? 60000 : 15000;
    const poller = createInboxPoller({ spreadMs: 1200, run: refresh, intervalMs, initialDelayMs: intervalMs, enabled: () => !document.hidden && !sessionEnded.current });
    window.addEventListener("focus", poller.wake);
    document.addEventListener("visibilitychange", poller.wake);
    return () => { poller.stop(); window.removeEventListener("focus", poller.wake); document.removeEventListener("visibilitychange", poller.wake); };
  }, [refresh, realtimeReady]);
  const postTypingLease = useCallback((conversationId: string, typing: boolean, keepalive = false) => {
    void fetch(`${base}/typing?conversationId=${encodeURIComponent(conversationId)}`, {
      method: "POST", cache: "no-store", keepalive,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ typing }),
    }).then(async response => {
      const body = await response.json().catch(() => null) as { ignored?: boolean } | null;
      if (typing && body?.ignored && typingLease.current.conversationId === conversationId) {
        typingLease.current = { active: false, conversationId: null, lastRenewedAt: 0 };
      }
    }).catch(() => {
      // A lease is intentionally best-effort; later keystrokes retry it and
      // failure must never stop an adviser from composing a reply.
    });
  }, [base]);
  const updateTypingLease = useCallback((conversationId: string, typing: boolean) => {
    const current = typingLease.current;
    if (!typing) {
      if (!current.active || current.conversationId !== conversationId) return;
      typingLease.current = { active: false, conversationId: null, lastRenewedAt: 0 };
      postTypingLease(conversationId, false, true);
      return;
    }
    const now = Date.now();
    if (current.active && current.conversationId === conversationId && now - current.lastRenewedAt < TYPING_LEASE_INPUT_THROTTLE_MS) return;
    typingLease.current = { active: true, conversationId, lastRenewedAt: now };
    postTypingLease(conversationId, true);
  }, [postTypingLease]);
  const releaseTypingLease = useCallback(() => {
    const current = typingLease.current;
    if (!current.active || !current.conversationId) return;
    typingLease.current = { active: false, conversationId: null, lastRenewedAt: 0 };
    postTypingLease(current.conversationId, false, true);
  }, [postTypingLease]);
  const handleDraftActivity = useCallback((typing: boolean) => {
    if (channel !== "tiktok" || !canManageBot || !selected) return;
    if (typing && !selected.botEnabled) return;
    updateTypingLease(selected.id, typing);
  }, [channel, canManageBot, selected, updateTypingLease]);
  useEffect(() => () => releaseTypingLease(), [releaseTypingLease]);
  const loadMessages = useCallback(async (id: string, older?: string, fresh = false, intent?: string) => {
    const version = messageVersion.current;
    let page: Page<SocialMessage> & { botEnabled: boolean };
    try {
      if (advisorHistory && !older && realtimeReady) {
        const mode = fresh ? "refresh" : "open";
        page = await inboxReads.run(`${base}?conversationId=${id}`, () => advisorHistory.read(id, mode, intent), fresh);
      } else {
        page = await get<typeof page>(`${base}?conversationId=${id}${older ? `&cursor=${encodeURIComponent(older)}` : ""}${fresh ? "&fresh=1" : ""}`, fresh, intent);
      }
    } catch (error) {
      if (selectedId.current !== id || messageVersion.current !== version) return;
      if ((error as { status?: number }).status === 403) window.dispatchEvent(new Event("super:inbox-logout"));
      if ([403, 404].includes((error as { status?: number }).status || 0)) {
        messageCache.current.delete(id); drafts.set(`${channel}:${id}`, { text: "", attachment: null });
        selectedId.current = null; setSelected(null); setMessages([]); messageVersion.current++;
      }
      setMessageLoading(false);
      throw error;
    }
    if (selectedId.current !== id || messageVersion.current !== version) return;
    setMessageLoading(false);
    if (!older) updatePreview(id, page.data);
    if (!older) setSelected(current => current?.id === id && current.botEnabled !== page.botEnabled ? { ...current, botEnabled: page.botEnabled } : current);
    setMessages(previous => {
      const firstPageComplete = advisorHistory && !older && !pagedBack.current && !page.nextCursor;
      const currentIds = firstPageComplete ? new Set(page.data.map(m => m.id)) : null;
      const keep = (m: SocialMessage) => !currentIds || m.id.startsWith("pending:") || currentIds.has(m.id);
      const merged = mergeSocialHistory(currentIds && !previous.every(keep) ? previous.filter(keep) : previous, page.data);
      if (merged === previous || advisorHistory) return merged;
      messageCache.current.delete(id); messageCache.current.set(id, merged.slice(-120));
      if (messageCache.current.size > 15) messageCache.current.delete(messageCache.current.keys().next().value!);
      return merged;
    });
    if (older) pagedBack.current = true;
    if (older || !pagedBack.current) setMessageCursor(page.nextCursor);
  }, [base, get, channel, drafts, updatePreview, advisorHistory, inboxReads, realtimeReady]);
  useEffect(() => {
    realtimeAction.current = async event => {
      const id = selectedId.current;
      const work: Promise<unknown>[] = [refresh(true)];
      if (id && (event.all || event.ids.includes(id)) && !sendLock.current) {
        // Let a slow initial page paint and keep its cursor. The event may
        // describe a newer message, so still read once after it settles.
        const version = messageVersion.current;
        const pending = inboxReads.inFlight(`${base}?conversationId=${id}`);
        if (pending) await pending.catch(() => undefined);
        if (selectedId.current === id && messageVersion.current === version && !sendLock.current) {
          work.push(loadMessages(id, undefined, true).catch(error => setError((error as Error).message)));
        }
      }
      await Promise.all(work);
    };
  }, [refresh, loadMessages, inboxReads, base]);
  useEffect(() => {
    const pump = createInboxEventPump(event => realtimeAction.current(event), 200, 1000);
    const close = connectInboxEvents(`${base}/events`, event => {
      historyIntent.invalidate(event);
      advisorHistory?.invalidate(event.all ? undefined : event.ids);
      pump.push(event);
    }, ready => {
      if (!ready) { historyIntent.cancel(); advisorHistory?.clear(); }
      setRealtimeReady(ready);
    }, removed => {
      if (!advisorHistory) return;
      historyIntent.cancel();
      for (const id of removed) {
        advisorHistory.remove(id);
        drafts.set(`${channel}:${id}`, { text: "", attachment: null });
      }
      if (selectedId.current && removed.includes(selectedId.current)) {
        selectedId.current = null;
        messageVersion.current++;
        setSelected(null); setMessages([]); setMessageLoading(false);
      }
      setConversations(rows => rows.filter(row => !removed.includes(row.id)));
      void latestRefresh.current(true);
    });
    return () => { close(); pump.stop(); };
  }, [base, historyIntent, advisorHistory, drafts, channel]);
  const activeConversationId = selected?.id;
  useEffect(() => {
    if (!activeConversationId) return;
    const poller = createInboxPoller({ spreadMs: 1200,
      run: () => loadMessages(activeConversationId), intervalMs: realtimeReady ? 60000 : 10000, initialDelayMs: realtimeReady ? 60000 : 10000,
      enabled: () => !document.hidden && !sessionEnded.current && !sendLock.current,
      onError: error => setError(error instanceof Error ? error.message : "No se pudo actualizar el historial."),
    });
    window.addEventListener("focus", poller.wake);
    document.addEventListener("visibilitychange", poller.wake);
    return () => { poller.stop(); window.removeEventListener("focus", poller.wake); document.removeEventListener("visibilitychange", poller.wake); };
  }, [activeConversationId, loadMessages, realtimeReady]);
  async function select(conversation: Conversation) {
    const { intent, fresh } = historyIntent.consume(conversation.id);
    if (conversation.id === selectedId.current && !error) return;
    releaseTypingLease();
    if(selectedId.current!==conversation.id) setOwned(undefined);
    setControlError(undefined);
    pagedBack.current = false;
    const version = ++messageVersion.current;
    const cached = messageCache.current.get(conversation.id) || [];
    selectedId.current = conversation.id; setSelected(conversation); setMessages(cached); setMessageCursor(null); setOlderRequest(null); setUncertain(false); setReactivatingBot(false); setMessageLoading(cached.length === 0); setError("");
    try { await loadMessages(conversation.id, undefined, fresh, intent); } catch (e) { setError((e as Error).message); }
    finally { if (selectedId.current === conversation.id && messageVersion.current === version) setMessageLoading(false); }
  }
  // A background refresh must not move an adviser back to an earlier chat.
  const openLinkedChat = useEffectEvent(() => {
    if (initialChat) void select(initialChat);
  });
  useEffect(() => { openLinkedChat(); }, [initialChat?.id]);
  function selectView(nextView: InboxView, advisorId = sourceId) {
    if (nextView === view && advisorId === sourceId) return;
    releaseTypingLease();
    listVersion.current++;
    listQuery.current = null;
    loadedPages.current = 1;
    setConversations([]);
    setCursor(null);
    setLoading(true);
    selectedId.current = null;
    setSelected(null);
    setMessages([]);
    setSelecting(false); setTargetId(""); setNotice("");
    setSourceId(advisorId);
    setChecked([]); setView(nextView);
  }
  async function loadMore() {
    if (!cursor) return;
    const version = listVersion.current;
    try {
      const page = await get<ConversationPage>(`${listUrl}&cursor=${encodeURIComponent(cursor)}`);
      if (version !== listVersion.current || sessionEnded.current) return;
      listVersion.current++;
      loadedPages.current++;
      setConversations(old => [...new Map([...old, ...page.data].map(c => [c.id, c])).values()]);
      setCursor(page.nextCursor);
      setReplyCounts(page.replyCounts);
    } catch (e) { if (version === listVersion.current) setError((e as Error).message); }
  }
  async function send(text: string, mediaFileId?: string) {
    if (!selected || selectedId.current !== selected.id || (!text.trim() && !mediaFileId) || uncertain) throw new Error("Revisa la conversación antes de enviar.");
    // MessageInput normally remains busy, but this synchronous guard also
    // closes the tiny window before React has painted the disabled composer.
    if (sendLock.current) return sendQueue.current;
    const id = selected.id;
    const requestId = crypto.randomUUID();
    const pendingId = `pending:${requestId}`;
    const optimisticMessage: SocialMessage = {
      id: pendingId, text: text.trim() || "Archivo adjunto", createdAt: new Date().toISOString(),
      contactInboxId: "", messageType: "outgoing", authorName: "Tú", deletedAt: null, sendError: null,
    };
    const replacePendingMessage = (message: SocialMessage) => {
      if (selectedId.current !== id) return;
      setMessages(current => {
        const remaining = current.filter(item => item.id !== pendingId);
        if (remaining.length === current.length) return current;
        return mergeSocialHistory(remaining, [message]);
      });
    };

    timeline.current?.showLatest();
    setError("");
    if (selectedId.current === id) setMessages(current => [...current, optimisticMessage]);
    pendingSendCount.current += 1;
    sendLock.current = true;
    setSending(true);

    const operation = async () => {
      let definitiveFailure = false;
      try {
        const response = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId: id, text: text.trim(), mediaFileId, requestId }) });
        const result = await readInboxResponse(response) as { error?: string; message?: SocialMessage };
        if (!response.ok) {
          definitiveFailure = response.status < 500;
          throw new Error(result.error || "No se pudo enviar.");
        }

        if (result.message?.sendError) {
          definitiveFailure = true;
          throw new Error(result.message.sendError);
        }
        const confirmed = result.message ? { ...optimisticMessage, ...result.message } : optimisticMessage;
        if (selectedId.current === id) messageVersion.current++;
        replacePendingMessage(confirmed);
        updatePreview(id, [confirmed]);
        if (channel === "messenger") {
          setSelected(current => current?.id === id ? { ...current, botEnabled: false } : current);
        }
        void latestRefresh.current(true);
        // Reconcile in the background. The acknowledgement has already made
        // the reply visible, so this must never hold up the composer.
        if (selectedId.current === id) void loadMessages(id, undefined, true).catch(error => setError((error as Error).message));
      } catch (error) {
        const message = error instanceof Error ? error.message : "No se pudo confirmar el envío.";
        replacePendingMessage({ ...optimisticMessage, sendError: message });
        if (selectedId.current === id) { setError(message); if (!definitiveFailure) setUncertain(true); }
        // Let the composer keep its text and attachment until delivery succeeds.
        throw new Error(message);
      }
    };

    const queued = sendQueue.current.catch(() => undefined).then(operation);
    sendQueue.current = queued;
    try {
      await queued;
    } finally {
      pendingSendCount.current -= 1;
      if (pendingSendCount.current === 0) {
        sendLock.current = false;
        setSending(false);
      }
    }
  }
  const controlVersion=useRef(0);
  useEffect(()=>{
    if(!activeConversationId)return;
    let cancelled = false;
    const seq=++controlVersion.current;
    const id=activeConversationId;
    void socialControl({channel,id,action:"read"}).then(result=>{
      if(cancelled||seq!==controlVersion.current||selectedId.current!==id)return;
      if("error" in result){setError(result.error);return;}
      setOwned(current=>({id,mine:result.mine,other:result.other,
        joined:result.other && current?.id===id && current.joined}));
    }).catch(()=>{if(!cancelled&&selectedId.current===id)setError("No se pudo consultar la atención.");});
    return ()=>{cancelled=true;};
  },[activeConversationId,channel,activeRow?.assignedAdvisorName,selected?.botEnabled]);
  const manual=!!selected && !selected.botEnabled && owned?.id===selected.id && owned.mine;
  const canJoin=!!selected && canManageBot && !selected.botEnabled && owned?.id===selected.id && owned.other;
  const shared=canJoin && !!owned.joined;
  const canReply=manual || shared;
  async function changeControl(resume:boolean, finish = false) {
    if (!selected || reactivatingBot || sendLock.current) return;
    if (finish && !window.confirm("¿Finalizar la atención y dejar el chat disponible para el equipo?")) return;
    ++controlVersion.current;
    const id = selected.id;
    setControlError(undefined);
    setReactivatingBot(true);
    setError("");
    try {
      const result=await socialControl({channel,id,action:finish?"finish":resume?"resume":"take"});
      if (selectedId.current !== id) return;
      if ("error" in result)throw new Error(result.error);
      messageVersion.current++;
      setMessageLoading(false);
      setOwned({id,mine:result.mine,other:result.other,joined:result.other});
      void latestRefresh.current(true);
      if (finish || resume) {
        if (mobileInbox) mobileInbox.back();
        selectedId.current = null;
        setSelected(null);
        setMessages([]);
        return;
      }
      setSelected(current => current?.id === id ? { ...current, botEnabled: resume } : current);
      setConversations(current => current.map(conversation => conversation.id === id ? { ...conversation, botEnabled: resume } : conversation));
      void loadMessages(id, undefined, true).catch(error => setError((error as Error).message));
    } catch (error) {
      if(selectedId.current===id)setControlError({id,message:error instanceof Error ? error.message : "No se pudo confirmar la atención."});
    } finally {
      setReactivatingBot(false);
    }
  }
  async function transferSelected() {
    if (transferring || !targetId || !checked.length) return;
    setTransferring(true);
    try {
      const response = await fetch("/api/admin/conversations/messenger-transfer", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: sourceId || undefined, advisorId: targetId, conversationIds: checked }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "No se pudo transferir la selección.");
      setNotice(`Conversaciones transferidas: ${result.count}.`);
      for (const id of checked) {
        advisorHistory?.remove(id);
        messageCache.current.delete(id);
        drafts.set(`${channel}:${id}`, { text: "", attachment: null });
      }
      setSelecting(false);
      setChecked([]);
      setTargetId("");
      setConversations(current => current.filter(c => !checked.includes(c.id)));
      loadedPages.current = 1;
      await latestRefresh.current(true);
    } catch (error) { setError((error as Error).message); }
    finally { setTransferring(false); }
  }

  async function upload(file: File) {
    if (!selected || selectedId.current !== selected.id) throw new Error("Selecciona una conversación.");
    setUploading(true);
    try {
    const form = new FormData(); form.append("file", file); form.append("conversationId", selected.id);
    const response = await fetch(`${base}/uploads`, { method: "POST", body: form });
    const result = await readInboxResponse(response);
    if (!response.ok) throw new Error(result.error || "No se pudo cargar el archivo.");
    return result.mediaFileId as string;
    } finally { setUploading(false); }
  }
  function toggleSelection() {
    setSelecting(!selecting);
    setChecked([]);
    setNotice("");
    setTargetId("");
    selectedId.current = null;
    setSelected(null);
    setMessages([]);
  }
  const socialBusy = !configured || sending || uploading || uncertain || reactivatingBot;
  const suggestionOpen = Boolean(selected && suggestionChat === selected.id);
  const draftTarget = selected && channel === "messenger" && !messageLoading &&
    lastTurn?.messageType === "incoming" && !lastTurn.deletedAt ? {
      channel: "MESSENGER" as const, conversationId: selected.id, messageId: lastTurn.id, advisor: !canManageBot,
    } : undefined;
  const catalogBlocked = !canReply || socialBusy || messageLoading;
  const catalogReason = !configured ? "El canal está desconectado. Puedes copiar el enlace."
    : !canReply ? "Toma el chat para enviar el catálogo." : "Espera a que termine la operación del chat.";
  const sendFromTools = async (text: string, media?: string) => {
    if (!selected || selectedId.current !== selected.id || sendLock.current) throw Error("Revisa el chat activo.");
    await send(text, media);
  };
  const customerPanel=channel==="messenger"&&selected&&activeRow&&(
    <MessengerCustomerPanel key={selected.id} chat={activeRow}>
      <AdvisorCatalog key={selected.id} customer={selected.name} chat={{channel:"MESSENGER",conversationId:selected.id}}
        disabled={catalogBlocked} upload={upload}
        blockedReason={catalogReason} send={sendFromTools} />
    </MessengerCustomerPanel>
  );
  const brief = selected && !canManageBot && channel === "messenger" &&
    <ChatBrief key={selected.id} brief={activeRow?.brief}
      turns={messages.slice(-35).filter(m => !m.deletedAt && !m.sendError && !m.systemEvent)
        .map(m => ({ text: m.text || "", incoming: m.messageType === "incoming",
          kind: !m.text?.trim() && m.attachments?.[0] ? socialAttachmentKind(m.attachments[0]) : "TEXT" }))} />;
  const saleTools = selected && manual && channel === "messenger" && <>
    {!canManageBot && <ChatPaymentReview key={"payment-" + selected.id} channel="MESSENGER"
      conversationId={selected.id} lastId={messages.at(-1)?.id} />}
    <QuoteTask key={"quote-" + selected.id} channel="MESSENGER" conversationId={selected.id} />
  </>;
  const adminActions = selected && canManageBot && (
    <div className="chat-header-actions">
      <TagButton key={selected.id} target={{channel,conversationId:selected.id}} />
      <Link prefetch={false} className="btn btn-outline" aria-label="Correcciones" href={`/admin/mensajes/correcciones?channel=${channel}&conversationId=${encodeURIComponent(selected.id)}`}>
        <MessageSquareText size={16} aria-hidden="true" />Correcciones
      </Link>
    </div>
  );
  return <div className={`messages-inbox-page ${styles.mobileInbox} ${wait.scope} ${selected ? styles.chatOpen : ""}`} data-chat-open={Boolean(selected) || undefined}>
    <header className="messages-page-header"><div><p className="eyebrow">Centro de Mensajes</p><h1>{title}</h1></div>
      <div className={styles.connection}><span className="messages-live-indicator"><i aria-hidden="true" />{authorizedAccounts === null ? "Comprobando conexión…" : connectedAccounts > 0 ? `${connectedAccounts} cuenta conectada · ${realtimeReady ? "En tiempo real" : "Actualización periódica"}` : "Sin conexión"}</span></div>
    </header>
    {authorizedAccounts !== null && !connectedAccounts && <p className={styles.notice}>{configured ? canManageConnection ? "Vincula tu cuenta o revisa su autorización para recibir y responder mensajes." : "Este canal aún no tiene una cuenta conectada." : "La conexión del servidor está pendiente de configuración."}</p>}
    <div className="messages-inbox-workspace"><div className={`messages-workspace ${selected ? "chat-open" : ""}`}>
      {error && <div className="messages-workspace-alert" role="alert"><span>{error}</span><button className="icon-btn" aria-label="Cerrar aviso" onClick={() => setError("")}>×</button></div>}
      <aside className="messages-sidebar" aria-label="Conversaciones">
        <div className="messages-sidebar-header">
          <div className={styles.toolbar}>
            <strong>{canManageBot ? "Conversaciones" : "Bandeja compartida"}</strong>
            <div className={styles.queueActions}>
              <button className="icon-btn" aria-label="Actualizar conversaciones" onClick={() => void refresh()}><RefreshCw size={17} /></button>
              {channel === "messenger" && !canManageBot && !selecting && (
                <TransferMenu disabled={transferring || sending || uploading} onSelect={toggleSelection} />
              )}
            </div>
          </div>
          <div className="messages-filters messages-view-tabs" role="group" aria-label="Vista de conversaciones">
            <button aria-pressed={view === "inbox"} className={`messages-filter-btn messages-view-tab ${view === "inbox" ? "active" : ""}`} onClick={() => selectView("inbox")} type="button">Todos</button>
            <button aria-pressed={view === "pending"} className={`messages-filter-btn messages-view-tab ${view === "pending" ? "active" : ""}`} onClick={() => selectView("pending")} type="button">En atención</button>
            <ReplyFilter active={view === "unanswered"} count={replyCount(replyCounts, sourceId)}
              withoutHuman={view === "withoutHuman"} onWithoutHuman={() => selectView("withoutHuman")}
              onClick={() => selectView("unanswered")} />
          </div>
          <input className="messages-search" aria-label="Buscar conversaciones" placeholder="Buscar cliente…" value={search} onChange={e => { setChecked([]); setSearch(e.target.value); }} />
        </div>
        {channel === "messenger" && (canManageBot || selecting || notice || view === "unanswered") && <div className="messages-bulk-transfer">
          {canManageBot && view === "unanswered" && <ReplyAdvisorFilters
            advisors={[{ id: "", name: "Todas" }, ...advisors]} counts={replyCounts}
            disabled={transferring} selected={sourceId} onSelect={id => selectView(view, id)} />}
          {canManageBot && view !== "unanswered" && <select aria-label="Bandeja asignada" disabled={transferring} value={sourceId}
            onChange={event => selectView(view, event.target.value)}>
            <option value="">Todas las bandejas</option>
            {advisors.map(a => <option key={a.id} value={a.id}>{a.name} · {replyCount(replyCounts, a.id)} por responder</option>)}
          </select>}
          {(selecting || (canManageBot && sourceId)) && <button className="messages-filter-btn" type="button" disabled={transferring || sending || uploading} onClick={toggleSelection}>
            {selecting ? "Cancelar selección" : "Seleccionar y transferir"}
          </button>}
          {selecting && <div className="messages-bulk-transfer-actions">
            <select aria-label="Asesor destinatario" value={targetId} disabled={transferring} onChange={e => setTargetId(e.target.value)}>
              <option value="">Transferir a…</option>
              {advisors.filter(a => a.id !== sourceId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <button type="button" className="btn btn-primary" disabled={!targetId || !checked.length || transferring} onClick={() => void transferSelected()}>Transferir ({checked.length})</button>
          </div>}
          <span role="status" className={wait.orderNote}>{notice || (view === "unanswered" ? "Mayor tiempo de espera primero" : "")}</span>
        </div>}
        {channel === "tiktok" && view === "unanswered" && <span role="status" className={wait.orderNote}>Mayor tiempo de espera primero</span>}
        <div className="messages-list">
          {loading ? <p className="messages-list-loader">Cargando…</p> : visibleConversations.length === 0 ? <p className="messages-list-hint">{view === "unanswered" ? "No hay conversaciones por responder." : view === "withoutHuman" ? "No hay chats sin atención humana." : view === "pending" ? "No hay conversaciones en atención." : canManageBot ? "No hay conversaciones para esta búsqueda." : "Aquí aparecerán los chats disponibles y los tuyos."}</p> : visibleConversations.map(c => {
            const overdue = isReplyOverdue(c, now);
            return selecting ? <label className="conversation-item" key={c.id} data-overdue={overdue || undefined}>
              <input type="checkbox" aria-label={`Seleccionar conversación con ${c.name}`} checked={checked.includes(c.id)}
                disabled={transferring || (!canManageBot && !c.assignedAdvisorName) || (!checked.includes(c.id) && checked.length >= 60)}
                onChange={e => setChecked(current => e.target.checked ? [...current, c.id] : current.filter(id => id !== c.id))} />
              <span className="conversation-name">{c.name}</span>
              <WaitTime chat={c} now={now} />
            </label> : <button
              key={c.id}
              type="button"
              disabled={sending || uploading || reactivatingBot}
              aria-pressed={selected?.id === c.id}
              onPointerEnter={e => { if (e.pointerType === "mouse" && !e.buttons) anticipate(c.id, 85); }}
              onPointerDown={e => { if (e.isPrimary && e.button === 0) anticipate(c.id, e.pointerType === "touch" ? 50 : 0); }}
              onPointerLeave={e => { if (e.pointerType !== "touch") historyIntent.cancel(c.id); }}
              onPointerCancel={() => historyIntent.cancel(c.id)}
              onFocus={e => { if (e.currentTarget.matches(":focus-visible")) anticipate(c.id, 85); }}
              onBlur={() => historyIntent.cancel(c.id)}
              onClick={() => void select(c)}
              className={`conversation-item ${selected?.id === c.id ? "active" : ""} ${styles.socialRow} ${wait.replyRow}`}
              data-active={selected?.id === c.id || undefined}
              data-needs-reply={c.needsReply || undefined}
              data-overdue={overdue || undefined}
            >
              <div className="conversation-avatar"><DynamicAvatar name={c.name} /></div>
              <div className="conversation-info">
                <div className="conversation-header">
                  <strong className="conversation-name" title={c.name}>{c.name}</strong>
                  {c.needsReply && <ReplyBadge overdue={overdue} />}
                </div>
                <div className="conversation-preview"><span className="conversation-last-msg">{c.preview}</span></div>
                <span className={wait.owner}>
                  {!canManageBot&&channel==="messenger"&&<SalesBadge brief={c.brief} text={c.needsReply?c.preview:""}/>}
                  {c.assignedAdvisorName ? <AdvisorBadge name={c.assignedAdvisorName} /> : "Disponible"}
                  {c.needsReply ? <WaitTime chat={c} now={now} /> : channel === "messenger" && <span>· {c.botEnabled?"Superbot":"Atención manual"}</span>}
                </span>
              </div>
            </button>;
          })}
          {cursor && <button className="messages-load-older" onClick={() => void loadMore()}>Ver más conversaciones</button>}
        </div>
      </aside>
      <section className="messages-main" aria-label="Mensajes" data-compact-chat={compactChat && Boolean(selected) || undefined}>
        {!selected ? <div className="empty-state"><MessageCircle size={64} /><h2>Centro de Mensajes</h2><p>Selecciona una conversación de {title} para responder.</p></div> : <>
          <div className="chat-header">
            <button className="icon-btn chat-header-back" aria-label="Volver a conversaciones"
              disabled={sending || uploading || reactivatingBot}
              onClick={() => {
                if (mobileInbox) { mobileInbox.back(); return; }
                selectedId.current = null; setSelected(null);
              }}>
              <ArrowLeft size={20} />
            </button>
            <div className="chat-header-info">
              <div className="chat-header-avatar"><DynamicAvatar name={selected.name} /></div>
              <div className={wait.chatIdentity} data-overdue={activeOverdue || undefined}>
                <h3 className="chat-header-name">{selected.name}</h3>
                <div className="chat-header-meta">
                  {channel === "messenger"
                    ? activeRow?.assignedAdvisorName ? <strong className={wait.advisor}>{activeRow.assignedAdvisorName}</strong> : title
                    : `${title} · ${selected.botEnabled ? "Super Bot activo" : "Atención humana"}`}
                  {activeRow?.needsReply ? <ReplyBadge overdue={activeOverdue} /> : channel === "messenger" && (selected.botEnabled?" · Superbot":" · Atención manual")}
                  {activeRow?.needsReply && <WaitTime chat={activeRow} now={now} />}
                </div>
              </div>
            </div>
            {compactChat ? (customerPanel || manual || adminActions) && <MobileChatTools
              onCategories={customerPanel ? () => setCategoryChat(selected.id) : undefined}
              onProducts={customerPanel ? () => drawer.current?.showModal() : undefined}
              onAdvisorTool={channel === "messenger" && canReply ? tool => tools.current?.open(tool) : undefined}
              onSuggestion={canReply && draftTarget ? () => setSuggestionChat(suggestionOpen ? undefined : selected.id) : undefined}
              suggestionOpen={suggestionOpen}
              onFinish={manual ? () => void changeControl(false, true) : undefined}
              onReturn={manual ? () => void changeControl(true) : undefined}
              busy={socialBusy}
              extra={<>{saleTools}{brief}</>}>
              {adminActions}
            </MobileChatTools> : <>
              {narrow && customerPanel && <button type="button" className="btn btn-outline" onClick={() => drawer.current?.showModal()} aria-haspopup="dialog">Productos y notas</button>}
              {adminActions}
            </>}
          </div>
          {!compactChat && brief}
          <ChatTimeline key={`history:${selected.id}`} ref={timeline} live rows={messages} followResize={compactChat}
            empty={messageLoading && <p>Cargando mensajes…</p>}
            loadingOlder={olderRequest === selected.id}
            onOlder={messageCursor ? () => {
              const id = selected.id;
              setOlderRequest(id);
              void loadMessages(id, messageCursor).catch(e => {
                if (selectedId.current === id) setError(e.message);
              }).finally(() => setOlderRequest(current => current === id ? null : current));
            } : undefined}
            renderMessage={(message, index) => (
              <SocialMessageBubble key={message.id} message={message} recent={index >= messages.length - 6}
                channel={channel} conversationId={selected.id} admin={canManageBot} question={questions[index]} />
            )} />
          <div className="chat-count">{messages.length} mensajes cargados
            {messages.length > HISTORY_WINDOW_SIZE && <button className="messages-latest" type="button" onClick={() => timeline.current?.showLatest()}>Ir al último</button>} · {channel === "messenger" ? "Responde dentro de las 24 horas del último mensaje del cliente." : "La disponibilidad depende de tu cuenta de TikTok."}</div>
          {controlError?.id===selected.id && <p role="alert" className="desk-error">{controlError.message}</p>}
          {(!compactChat || !manual) && <div className="desk-line">
            <DeskControl manual={manual} automatic={selected.botEnabled} canJoin={canJoin} shared={shared}
              owner={owned?.id===selected.id&&owned.other?activeRow?.assignedAdvisorName || "otra persona":undefined}
              busy={socialBusy}
              onFinish={()=>void changeControl(false, true)} onTake={()=>void changeControl(false)} onReturn={()=>void changeControl(true)}/>
          </div>}
          {uncertain && <p className={styles.notice}>Comprueba el envío antes de repetirlo. <button className="btn btn-outline" onClick={async () => { try { await loadMessages(selected.id); setUncertain(false); setError(""); } catch (e) { setError((e as Error).message); } }}>Revisar conversación</button></p>}
          {canReply&&<>
          {!compactChat && saleTools}
          {channel==="messenger"&&<AdvisorTools ref={tools} toolsOnly={compactChat} key={"tools-"+selected.id} chat={{channel:"MESSENGER",conversationId:selected.id,customer:selected.name,
            incoming:canManageBot ? messages.findLast(m=>m.messageType==="incoming"&&!m.deletedAt)?.text||"" :
              lastTurn?.messageType==="incoming"&&!lastTurn.deletedAt ? lastTurn.text||"" : "",
            advisor:!canManageBot,disabled:sending||uploading||uncertain||reactivatingBot||messageLoading,upload,
            send:sendFromTools}}/>}
          <MessageInput key={`composer:${selected.id}`}
            astraDraft={draftTarget}
            showAstraSuggestion={!compactChat || suggestionOpen}
            initialDraft={drafts.get(`${channel}:${selected.id}`).text} initialAttachment={drafts.get(`${channel}:${selected.id}`).attachment} onDraftChange={text => drafts.set(`${channel}:${selected.id}`, { ...drafts.get(`${channel}:${selected.id}`), text })} onAttachmentChange={attachment => drafts.set(`${channel}:${selected.id}`, { ...drafts.get(`${channel}:${selected.id}`), attachment })} disabled={sending || uploading || uncertain || reactivatingBot} onSendMessage={send} onUploadFile={upload} onDraftActivity={canManageBot ? handleDraftActivity : undefined} releaseDraftOnSend={channel !== "tiktok"} maxFileSizeMB={5} maxLength={1000} attachmentsEnabled={channel === "messenger"} accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv" />
          {!compactChat && <div className={styles.help}>{channel==="messenger"?"Adjunta imágenes, PDF, documentos, videos o audio (hasta 5 MB).":shared?"La persona asignada conserva la atención.":"Devuelve el chat a Superbot al terminar."}</div>}
          </>}
        </>}
      </section>
      {compactChat && categoryChat && categoryChat === selected?.id && customerPanel && (
        <MobileCategoryCatalog key={"categories:" + categoryChat} disabled={catalogBlocked} blockedReason={catalogReason}
          onClose={() => setCategoryChat(undefined)} send={sendFromTools} />
      )}
      {customerPanel&&(narrow?
        <dialog key={selected?.id} ref={drawer} className={styles.customerDrawer} aria-label="Productos y notas">
          <button className="btn btn-outline" type="button" onClick={()=>drawer.current?.close()}>Volver al chat</button>
          {customerPanel}
        </dialog>:<DeskSidePanel>{customerPanel}</DeskSidePanel>)}
    </div></div>
  </div>;
}

const messageDate = new Intl.DateTimeFormat("es-PE", {
  year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
});

const SocialMessageBubble = memo(function SocialMessageBubble({ message, recent, channel, conversationId, question, admin }: {
  message: SocialMessage; recent: boolean; channel: SocialChannel; conversationId: string; question: string; admin: boolean;
}) {
  const created = Date.parse(message.createdAt);
  return (
    <article className={`message-bubble ${message.messageType === "outgoing" ? "message-agent" : "message-customer"} ${message.sendError ? "message-failed" : ""}`}>
      {message.messageType === "outgoing" && !message.systemEvent && (
        <MessageAuthor name={message.authorName} pending={message.id.startsWith("pending:") || Boolean(message.sendError)} />
      )}
      <div className="message-content">
        <p className={styles.messageText}>{message.deletedAt ? "Mensaje eliminado" : message.text}</p>
        {message.attachments?.map(file => <SocialAttachment key={file.id} file={file} recent={recent} />)}
      </div>
      <span className="message-time">
        {Number.isFinite(created) ? messageDate.format(created) : new Date(created).toString()}
        <DeliveryReceipt status={message.receipt} />
      </span>
      {message.messageType === "outgoing" && message.text && !message.deletedAt && !message.sendError &&
        !message.systemEvent && !message.id.startsWith("pending:") &&
        <CoachButton context={{ channel, conversationId, question, reply: message.text, admin }} />}
      {message.sendError && <small className={styles.sendError}>{message.sendError}</small>}
    </article>
  );
});

function SocialAttachment({ file, recent }: { file: NonNullable<SocialMessage["attachments"]>[number]; recent: boolean }) {
  if (!file.url) return <span>El proveedor no entregó un enlace descargable para este adjunto.</span>;
  const type = socialAttachmentKind(file);
  if (type === "image") return <SocialImageAttachment key={file.url} url={file.url} name={file.name} recent={recent} className={styles.image} />;
  if (type === "audio") return <VoicePlayer key={file.url} src={file.url}/>;
  if (type === "video") return <video className={styles.media} controls preload="none" src={file.url} />;
  return <DocumentAttachment src={file.url} originalUrl={file.url} metadata={{ filename: file.name }} />;
}
