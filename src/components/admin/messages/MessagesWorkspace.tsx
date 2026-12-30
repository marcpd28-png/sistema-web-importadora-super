"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MessageCircle, TriangleAlert, X } from "lucide-react";
import { ChatTimeline } from "./ChatTimeline";
import { AdvisorCalls } from "@/components/web-call";
import { HISTORY_WINDOW_SIZE } from "@/lib/history-window";
import { createInboxPoller } from "@/lib/inbox-poller";
import { DeskControl, DeskSidePanel } from "./DeskControls";
import { ChatHeader } from "./ChatHeader";
import { ChatBrief } from "./SalesBrief";
import { salesCue } from "@/lib/sales-brief";
import { ConversationList, type ConversationFilters } from "./ConversationList";
import { useReplyClock } from "./ReplyWait";
import type { ReplyCounts } from "@/lib/inbox-wait";
import wait from "./ReplyWait.module.css";
import { CustomerPanel } from "./CustomerPanel";
import {AdvisorCatalog} from "./AdvisorCatalog";
import { AdvisorTools, type AdvisorChatTools } from "./AdvisorTools";
import { MobileCategoryCatalog } from "./MobileChatTools";
import { useAdminMobile } from "@/components/admin/use-admin-mobile";
import { getMediaSource, MessageBubble } from "./MessageBubble";
import { WebQuoteEditor } from "./WebQuoteEditor";
import { AstraDraft } from "./AstraDraft";
import {QuoteTask} from "./QuoteTask";
import {ChatPaymentReview} from "./WebPaymentReview";
import { MessageInput } from "./MessageInput";
import { useMobileInbox } from "./mobile-inbox-context";
import type { ChatMessage, Conversation, MessageType } from "@/types/messages";
import { createMessageReply, readMessageReply, type MessageReply } from "@/lib/message-reply";
import { mergeChatMessages } from "@/lib/message-client-dedupe";
import { webCatalogInboxMessages } from "@/lib/web-catalog";
import { staffName } from "@/lib/message-author";
import { unreadChanged } from "./use-unread-counts";

const CONVERSATION_PAGE_SIZE = 30;
const MESSAGE_PAGE_SIZE = 60;
const CONVERSATION_POLL_MS = 10000;
const MESSAGE_POLL_MS = 5000;

const DEFAULT_FILTERS: ConversationFilters = {
  assignedUserId: "",
  channel: "",
  dateFrom: "",
  dateTo: "",
  phone: "",
  q: "",
  search: "",
  status: "",
  unreadOnly: false,
  unanswered: false,
  withoutHuman: false,
};

type ConversationsResponse = {
  hasMore: boolean;
  items: Conversation[];
  openConversation?: Conversation;
  replyCounts?: ReplyCounts;
  page: number;
  total?: number;
  totalPages?: number;
};

type MessagesResponse = {
  hasMore: boolean;
  items: ChatMessage[];
  latestId: string | null;
  latestAt: string | null;
  nextBeforeId: string | null;
  nextBefore: string | null;
  total: number;
};

export type AssignmentViewer = {
  id: string;
  name: string;
  isMessagingOwner: boolean;
};

export type AdvisorTarget = {
  id: string;
  name: string;
};

function useDebouncedValue<T>(value: T, delayMs: number) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedValue(value), delayMs);
    return () => window.clearTimeout(timeout);
  }, [delayMs, value]);

  return debouncedValue;
}

function appendParam(params: URLSearchParams, key: string, value: string | boolean | undefined) {
  if (typeof value === "boolean") {
    if (value) {
      params.set(key, "true");
    }
    return;
  }

  if (value?.trim()) {
    params.set(key, value.trim());
  }
}

function buildConversationParams(filters: ConversationFilters, page: number, includeTotal = true) {
  const params = new URLSearchParams({
    limit: String(CONVERSATION_PAGE_SIZE),
    page: String(page),
    t: String(Date.now()),
  });

  appendParam(params, "search", filters.search);
  appendParam(params, "channel", filters.channel);
  appendParam(params, "phone", filters.phone);
  appendParam(params, "q", filters.q);
  appendParam(params, "dateFrom", filters.dateFrom);
  appendParam(params, "dateTo", filters.dateTo);
  appendParam(params, "status", filters.status || undefined);
  appendParam(params, "unreadOnly", filters.unreadOnly);
  appendParam(params, "unanswered", filters.unanswered);
  appendParam(params, "withoutHuman", filters.withoutHuman);
  appendParam(params, "webArchive", !!filters.webArchive);
  appendParam(params, "onlineOnly", !!filters.onlineOnly);
  appendParam(params, "assignedUserId", filters.assignedUserId);
  if (!includeTotal) params.set("includeTotal", "false");

  return params;
}

function buildMessageParams(
  filters: ConversationFilters,
  extra?: { after?: string; afterId?: string; before?: string; beforeId?: string },
) {
  const params = new URLSearchParams({
    limit: String(MESSAGE_PAGE_SIZE),
    t: String(Date.now()),
  });

  appendParam(params, "q", filters.q);
  appendParam(params, "dateFrom", filters.dateFrom);
  appendParam(params, "dateTo", filters.dateTo);
  appendParam(params, "before", extra?.before);
  appendParam(params, "beforeId", extra?.beforeId);
  appendParam(params, "after", extra?.after);
  appendParam(params, "afterId", extra?.afterId);

  return params;
}

async function fetchConversationsPage(
  filters: ConversationFilters,
  page: number,
  conversationApiBase: string,
  options: { includeTotal?: boolean; signal?: AbortSignal; openId?: string } = {},
) {
  const params = buildConversationParams(filters, page, options.includeTotal);
  if (page === 1) appendParam(params, "openConversationId", options.openId);
  const response = await fetch(`${conversationApiBase}?${params.toString()}`, {
    cache: "no-store",
    signal: options.signal,
  });

  if (!response.ok) {
    throw new Error("No se pudieron cargar las conversaciones.");
  }

  return (await response.json()) as ConversationsResponse;
}

async function fetchMessagesPage(
  conversationId: string,
  filters: ConversationFilters,
  conversationApiBase: string,
  extra?: { after?: string; afterId?: string; before?: string; beforeId?: string },
  signal?: AbortSignal,
  version?: string,
) {
  const params = buildMessageParams(filters, extra);
  const response = await fetch(`${conversationApiBase}/${conversationId}/messages?${params.toString()}`, {
    cache: "no-store",
    headers: version ? { "X-History-Version": version } : undefined,
    signal,
  });

  if (response.status === 204 && version) return null;
  if (!response.ok) {
    throw Object.assign(new Error("No se pudieron cargar los mensajes."), { status: response.status });
  }

  const data = await response.json() as MessagesResponse;
  return { ...data, version: response.headers.get("X-History-Version") ?? undefined };
}

function sortConversations(conversations: Conversation[]) {
  return [...conversations].sort(
    (a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime(),
  );
}

function mergeConversations(base: Conversation[], incoming: Conversation[], unanswered = false) {
  const byId = new Map<string, Conversation>();

  for (const conversation of base) {
    byId.set(conversation.id, conversation);
  }

  for (const conversation of incoming) {
    byId.set(conversation.id, conversation);
  }

  // The server already sorted the entire unanswered queue by first wait.
  return unanswered ? [...byId.values()] : sortConversations([...byId.values()]);
}

function mergeMessages(base: ChatMessage[], incoming: ChatMessage[]) {
  return mergeChatMessages(base, incoming);
}

function asMessageType(value: string): MessageType {
  const allowedTypes: MessageType[] = ["TEXT", "IMAGE", "VIDEO", "DOCUMENT", "AUDIO", "LOCATION", "CONTACT", "UNKNOWN"];
  return allowedTypes.includes(value as MessageType) ? (value as MessageType) : "TEXT";
}

function watchPanel(update:()=>void){
  const media=window.matchMedia("(max-width:1280px)");
  media.addEventListener("change",update);
  return ()=>media.removeEventListener("change",update);
}

export function MessagesWorkspace({
  initialChannel = "",
  initialSearch = "", initialId,
  canManageBot = true,
  conversationApiBase = "/api/admin/conversations",
  readOnly: channelReadOnly = false,
  uploadEndpoint,
  viewer,
  advisorTargets,
}: {
  initialChannel?: ConversationFilters["channel"];
  initialSearch?: string;
  initialId?: string;
  canManageBot?: boolean;
  conversationApiBase?: string;
  readOnly?: boolean;
  uploadEndpoint?: string;
  viewer: AssignmentViewer;
  advisorTargets: AdvisorTarget[];
}) {
  const mobileInbox = useMobileInbox();
  const compactChat = useAdminMobile();
  const tools = useRef<AdvisorChatTools>(null);
  const [categoryChat, setCategoryChat] = useState<string>();
  const [suggestionChat, setSuggestionChat] = useState<string>();
  const clockNow = useReplyClock(CONVERSATION_POLL_MS);
  const [filters, setFilters] = useState<ConversationFilters>({ ...DEFAULT_FILTERS, channel: initialChannel, search: initialSearch });
  const debouncedFilters = useDebouncedValue(filters, 350);
  const messageFilters = useMemo(
    () => ({
      ...DEFAULT_FILTERS,
    }),
    [],
  );

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [replyCounts, setReplyCounts] = useState<ReplyCounts>();
  const [openConversation, setOpenConversation] = useState<Conversation>();
  const [conversationPage, setConversationPage] = useState(1);
  const [conversationTotal, setConversationTotal] = useState(0);
  const [conversationHasMore, setConversationHasMore] = useState(false);
  const [activeMessages, setActiveMessages] = useState<ChatMessage[]>([]);
  const [activeId, setActiveId] = useState<string | undefined>(initialId);
  const [replyTo, setReplyTo] = useState<MessageReply | null>(null);
  const [messageTotal, setMessageTotal] = useState(0);
  const [messageHasMore, setMessageHasMore] = useState(false);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [loadingMoreConversations, setLoadingMoreConversations] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [controlError,setControlError] = useState<{id:string;message:string}>();
  const assignmentVersion=useRef(0);
  const [assignmentAnnouncement, setAssignmentAnnouncement] = useState("");
  const [selectedConversationIds, setSelectedConversationIds] = useState<string[]>([]);
  const timeline = useRef<ChatTimeline<ChatMessage>>(null);
  const [quoteReceipt, setQuoteReceipt] = useState<string>();
  const activeMessagesRef = useRef<ChatMessage[]>([]);
  const conversationsRef = useRef<Conversation[]>([]);
  const listController = useRef<AbortController | null>(null);
  const historyController = useRef<AbortController | null>(null);
  const loadedPages = useRef(1);
  const openId = useRef<string | undefined>(initialId);
  const refreshListNow = useRef<() => void>(() => {});
  useEffect(() => { openId.current = activeId; }, [activeId]);
  const activeConversation = conversations.find((conversation) => conversation.id === activeId)
    ?? (openConversation?.id === activeId ? openConversation : undefined);
  const webChat = activeConversation?.channel === "WEB";
  const readOnly = channelReadOnly || !!filters.webArchive || !!debouncedFilters.webArchive ||
    (webChat && activeConversation.webInboxPhone === null);
  const visibleMessages = useMemo(() => webChat ? webCatalogInboxMessages(activeMessages) : activeMessages, [activeMessages, webChat]);
  const quotedPhoto = replyTo && activeMessages.find(m => m.id === replyTo.id && m.conversationId === activeId && m.messageType === "IMAGE" && m.status !== "deleted");
  const webOwner = webChat && activeConversation.assignedUserId === viewer.id && !activeConversation.botEnabled;
  const whatsapp = activeConversation?.channel === "WHATSAPP";
  const [joined, setJoined] = useState<{ id: string; owner: string }>();
  const canJoin = !!activeConversation && viewer.isMessagingOwner && !!activeConversation.assignedUserId &&
    activeConversation.assignedUserId !== viewer.id && !activeConversation.botEnabled && activeConversation.status !== "CERRADO";
  const shared = canJoin && joined?.id === activeConversation.id && joined.owner === activeConversation.assignedUserId;
  const canReplyOnWeb = (webOwner || (webChat && shared)) && !readOnly;
  const manual = webOwner || (whatsapp && activeConversation.assignedUserId===viewer.id && !activeConversation.botEnabled);
  const historyOnly = readOnly || ((whatsapp||webChat) && !manual && !shared);
  const drawer=useRef<HTMLDialogElement>(null);
  const narrow=useSyncExternalStore(watchPanel,()=>window.matchMedia("(max-width:1280px)").matches,()=>false);
  const lastTurn = activeMessages.at(-1);
  const whatsappExpired = whatsapp && (!activeConversation.whatsappLastInboundAt ||
    clockNow - new Date(activeConversation.whatsappLastInboundAt).getTime() >= 86_400_000);
  const confirmRead = useCallback(async (id: string) => {
    if (viewer.isMessagingOwner || !manual || document.visibilityState !== "visible") return;
    const response = await fetch(`/api/admin/conversations/${id}`, {
      body: JSON.stringify({ markAsRead: true }),
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    });
    if (!response.ok) throw new Error("No se pudo marcar la conversación como leída.");
    setConversations(current => current.map(chat => chat.id === id ? { ...chat, unreadCount: 0 } : chat));
    window.dispatchEvent(new Event(unreadChanged));
  }, [viewer.isMessagingOwner, manual]);
  const debouncedConversationKey = useMemo(() => JSON.stringify(debouncedFilters), [debouncedFilters]);

  useEffect(() => {
    activeMessagesRef.current = activeMessages;
  }, [activeMessages]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    const controller = new AbortController();
    const filtersSnapshot = debouncedFilters;
    listController.current = controller;
    loadedPages.current = 1;
    let refreshing = true;

    const loadInitialConversations = async () => {
      const before=assignmentVersion.current;
      setLoadingConversations(true);
      setConversationPage(1);

      try {
        const data = await fetchConversationsPage(filtersSnapshot, 1, conversationApiBase, { signal: controller.signal, openId: openId.current });
        if (controller.signal.aborted || before!==assignmentVersion.current) return;
        setWorkspaceError(null);
        setConversations(data.items);
        setReplyCounts(data.replyCounts);
        setOpenConversation(data.openConversation);
        setConversationTotal(data.total ?? data.items.length);
        setConversationHasMore(data.hasMore);
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("Failed to fetch conversations", error);
          setWorkspaceError(error instanceof Error ? error.message : "No se pudieron cargar las conversaciones.");
        }
      } finally {
        refreshing = false;
        if (!controller.signal.aborted) {
          setLoadingConversations(false);
        }
      }
    };

    loadInitialConversations();

    let revision = 0;
    const refreshList = async () => {
      const before=assignmentVersion.current;
      const version = ++revision;
      refreshing = true;
      try {
        const signal = controller.signal;
        const data = await fetchConversationsPage(filtersSnapshot, 1, conversationApiBase,
          { includeTotal: filtersSnapshot.unanswered || filtersSnapshot.withoutHuman || filtersSnapshot.onlineOnly, signal, openId: openId.current });
        if (signal.aborted || version !== revision) return;
        let merged = data.items;
        let hasMore = data.hasMore;
        if (filtersSnapshot.unanswered || filtersSnapshot.withoutHuman || filtersSnapshot.onlineOnly) {
          // A reply can move every subsequent page up one position.
          let page = 1;
          while (hasMore && page < loadedPages.current) {
            const more = await fetchConversationsPage(filtersSnapshot, ++page, conversationApiBase, { includeTotal: false, signal });
            if (signal.aborted || version !== revision) return;
            merged = mergeConversations(merged, more.items, true);
            hasMore = more.hasMore;
          }
          loadedPages.current = page;
          setConversationPage(page);
        } else if (loadedPages.current > 1) {
          merged = mergeConversations(conversationsRef.current, merged);
        }
        if(before!==assignmentVersion.current)return;
        setConversations(merged);
        setReplyCounts(data.replyCounts);
        setOpenConversation(data.openConversation);
        setConversationTotal((current) => data.total ?? Math.max(current, merged.length));
        setConversationHasMore(hasMore);
      } catch (error) {
        if (!controller.signal.aborted) console.error("Failed to refresh conversations", error);
        return false;
      } finally {
        if (version === revision) refreshing = false;
      }
    };
    refreshListNow.current = () => { void refreshList(); };
    const intervalMs = filtersSnapshot.channel === "WEB" || filtersSnapshot.onlineOnly ? 3000 : CONVERSATION_POLL_MS;
    const poller = createInboxPoller({
      run: refreshList, enabled: () => !document.hidden && !refreshing,
      intervalMs, initialDelayMs: intervalMs, spreadMs: intervalMs / 10,
    });
    document.addEventListener("visibilitychange", poller.wake);
    return () => {
      controller.abort();
      poller.stop();
      document.removeEventListener("visibilitychange", poller.wake);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationApiBase, debouncedConversationKey, refreshNonce]);

  useEffect(() => {
    if (!activeId) {
      return undefined;
    }

    const controller = new AbortController();
    historyController.current = controller;
    const filtersSnapshot = messageFilters;
    let busy = true;
    let version: string | undefined;
    let validatedAt = 0;
    const deny = (error: unknown) => {
      if (![403, 404].includes((error as { status?: number }).status ?? 0)) return false;
      controller.abort();
      setActiveId(undefined);
      setReplyTo(null);
      setActiveMessages([]);
      setConversations(current => current.filter(chat => chat.id !== activeId));
      setWorkspaceError("Esta conversación ya no está disponible en tu bandeja.");
      return true;
    };

    const loadInitialMessages = async () => {
      setLoadingMessages(true);

      try {
        const data = await fetchMessagesPage(activeId, filtersSnapshot, conversationApiBase, undefined, controller.signal);
        if (controller.signal.aborted || !data) return;
        version = data.version;
        validatedAt = Date.now();
        setWorkspaceError(null);
        // Apply the same reconciliation used by polling so legacy duplicate
        // rows cannot reappear when a conversation is opened.
        setActiveMessages(current => mergeMessages(current, data.items));
        setMessageTotal(data.total);
        setMessageHasMore(data.hasMore);
        if (!controller.signal.aborted) await confirmRead(activeId);
      } catch (error) {
        if (!controller.signal.aborted && !deny(error)) {
          console.error("Failed to fetch messages", error);
          setWorkspaceError(error instanceof Error ? error.message : "No se pudieron cargar los mensajes.");
        }
      } finally {
        busy = false;
        if (!controller.signal.aborted) {
          setLoadingMessages(false);
        }
      }
    };

    loadInitialMessages();

    const intervalMs = webChat ? 1500 : MESSAGE_POLL_MS;
    const poller = createInboxPoller({
      intervalMs, initialDelayMs: intervalMs, spreadMs: intervalMs / 10,
      enabled: () => !document.hidden && !busy && !controller.signal.aborted,
      run: async () => {
        // Compare the entire recent page including receipts. Periodically
        // refresh the total even if only older messages have changed.
        const token = Date.now() - validatedAt < 60_000 ? version : undefined;
        const data = await fetchMessagesPage(activeId, filtersSnapshot, conversationApiBase, undefined, controller.signal, token);
        if (controller.signal.aborted) return;
        const unread = conversationsRef.current.some(chat => chat.id === activeId && chat.unreadCount > 0);
        if (!data) {
          if (unread) await confirmRead(activeId);
          return;
        }
        version = data.version;
        validatedAt = Date.now();
        const knownIds = new Set(activeMessagesRef.current.map(message => message.id));
        const incoming = data.items.some(message => message.direction === "INBOUND" && !knownIds.has(message.id));
        setActiveMessages(current => mergeMessages(current, data.items));
        setMessageTotal(data.total);
        if (unread || incoming) await confirmRead(activeId);
      },
      onError: error => {
        if (!controller.signal.aborted && !deny(error)) console.error("Failed to poll messages", error);
      },
    });
    document.addEventListener("visibilitychange", poller.wake);
    return () => {
      controller.abort();
      historyController.current = null;
      poller.stop();
      document.removeEventListener("visibilitychange", poller.wake);
    };
  }, [activeId, confirmRead, conversationApiBase, messageFilters, webChat]);

  const handleFiltersChange = useCallback((nextFilters: Partial<ConversationFilters>) => {
    setFilters((current) => ({
      ...current,
      ...("unanswered" in nextFilters || "webArchive" in nextFilters || "channel" in nextFilters
        ? { onlineOnly: false } : {}),
      ...nextFilters,
    }));
    setSelectedConversationIds([]);
  }, []);

  const handleLoadMoreConversations = useCallback(async () => {
    if (loadingConversations || loadingMoreConversations || !conversationHasMore) {
      return;
    }

    const signal = listController.current?.signal;
    const nextPage = conversationPage + 1;
    setLoadingMoreConversations(true);

    try {
      const data = await fetchConversationsPage(debouncedFilters, nextPage, conversationApiBase, { includeTotal: false, signal });
      if (signal?.aborted) return;
      loadedPages.current = nextPage;
      setConversations((current) => mergeConversations(current, data.items, debouncedFilters.unanswered));
      setConversationPage(nextPage);
      setConversationTotal((current) => data.total ?? Math.max(current, data.items.length));
      setConversationHasMore(data.hasMore);
    } catch (error) {
      console.error("Failed to load more conversations", error);
    } finally {
      setLoadingMoreConversations(false);
    }
  }, [
    conversationHasMore,
    conversationPage,
    conversationApiBase,
    debouncedFilters,
    loadingConversations,
    loadingMoreConversations,
  ]);

  const handleLoadOlderMessages = useCallback(async () => {
    const signal = historyController.current?.signal;
    if (!signal || signal.aborted || !activeId || loadingMessages || loadingOlderMessages || !messageHasMore) {
      return;
    }

    const oldestMessage = activeMessagesRef.current[0];

    if (!oldestMessage) {
      return;
    }

    setLoadingOlderMessages(true);

    try {
      const data = await fetchMessagesPage(activeId, messageFilters, conversationApiBase, {
        beforeId: oldestMessage.id,
        before: new Date(oldestMessage.createdAt).toISOString(),
      }, signal);
      if (signal.aborted || !data) return;

      setActiveMessages((current) => mergeMessages(data.items, current));
      setMessageTotal(data.total);
      setMessageHasMore(data.hasMore);
    } catch (error) {
      if (!signal.aborted) console.error("Failed to load older messages", error);
    } finally {
      if (!signal.aborted) setLoadingOlderMessages(false);
    }
  }, [activeId, conversationApiBase, loadingMessages, loadingOlderMessages, messageFilters, messageHasMore]);

  const applyConversationAssignment = useCallback((updated: Conversation) => {
    assignmentVersion.current++;
    setOpenConversation(current => current?.id === updated.id ? { ...current, ...updated } : current);
    setConversations((current) => current.map((conversation) => (
      conversation.id === updated.id
        ? { ...conversation, ...updated, lastMessage: conversation.lastMessage }
        : conversation
    )));
  }, []);

  const claimConversation = useCallback(async (id: string, action: "claim" | "release" | "resume" = "claim", outcome?: string) => {
    setAssignmentBusy(true);
    setControlError(undefined);
    try {
      const response = await fetch(`/api/admin/conversations/${id}/assignment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, outcome }),
        signal: AbortSignal.timeout(20000),
      });
      const payload = await response.json().catch(() => null) as Conversation | { error?: string } | null;
      if (!response.ok) {
        const reason = payload && "error" in payload ? payload.error : "No se pudo tomar la conversación.";
        throw new Error(reason || "No se pudo tomar la conversación.");
      }
      if(!payload || !("id" in payload) || payload.id!==id)throw new Error("No se pudo confirmar el cambio. Actualiza el chat.");
      const claimed = payload as Conversation;
      applyConversationAssignment(claimed);
      return claimed;
    } catch (error) {
      const reason = error instanceof Error && error.name!=="TimeoutError" && !(error instanceof TypeError)
        ? error.message : "No se pudo confirmar el cambio. Revisa la conexión y vuelve a intentarlo.";
      setControlError({id,message:reason});
      setAssignmentAnnouncement(reason);
      setRefreshNonce((value) => value + 1);
      return null;
    } finally {
      setAssignmentBusy(false);
    }
  }, [applyConversationAssignment]);

  const handleSelectConversation = async (id: string) => {
    if (assignmentBusy || id === activeId) return;
    const target = conversations.find(chat => chat.id === id);
    if (!target) return;
    // Reading a shared thread leaves automation and assignment untouched.

    openId.current = id;
    setQuoteReceipt(undefined);
    setActiveId(id);
    setLoadingOlderMessages(false);
    setReplyTo(null);
    setActiveMessages([]);
    setMessageTotal(0);
    setMessageHasMore(false);
  };

  const handleBackToConversations = () => {
    openId.current = undefined;
    setQuoteReceipt(undefined);
    if (mobileInbox) { mobileInbox.back(); return; }
    setReplyTo(null);
    setActiveId(undefined);
    setActiveMessages([]);
    setMessageTotal(0);
    setMessageHasMore(false);
  };

  const handleSendMessage = useCallback(async (content: string, mediaUrl?: string, type: string = "TEXT", reply: MessageReply | null = replyTo) => {
    if (!activeId || openId.current !== activeId || assignmentBusy) {
      throw new Error("Revisa la conversación activa.");
    }

    const now = new Date();
    const historySignal = historyController.current?.signal;
    setReplyTo(null);
    const replyMetadata = { authorName: staffName(viewer.name), ...(reply ? { replyTo: reply } : {}) };
    const requestId = crypto.randomUUID();
    const messageType = asMessageType(type);
    const tempMessage: ChatMessage = {
      content,
      conversationId: activeId,
      createdAt: now,
      direction: "OUTBOUND",
      externalMessageId: null,
      id: `m-new-${now.getTime()}`,
      mediaUrl: mediaUrl || null,
      messageType,
      metadata: { requestId, ...replyMetadata },
      senderType: "AGENT",
      status: "sending",
    };

    setActiveMessages((current) => [...current, tempMessage]);
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === activeId
          ? {
              ...conversation,
              botEnabled: false,
              lastMessage: {
                content,
                createdAt: now,
                direction: "OUTBOUND",
                id: tempMessage.id,
                messageType,
                senderType: "AGENT",
              },
              lastMessageAt: now,
              status: conversation.status === "AUTOMATICO" ? "ATENDIENDO" : conversation.status,
            }
          : conversation,
      ),
    );
    timeline.current?.showLatest();

    try {
      const response = await fetch(`/api/admin/conversations/${activeId}/messages`, {
        body: JSON.stringify({ content, type, mediaUrl: mediaUrl || undefined, requestId, replyToMessageId: reply?.id }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || "No se pudo enviar el mensaje.");
      }

      const savedMessage = (await response.json()) as ChatMessage;
      if (messageType === "DOCUMENT" && mediaUrl?.startsWith("/api/admin/quotes/")) {
        if (savedMessage.status === "failed") throw Error("El canal rechazó el PDF. Revisa el saldo y el estado de la línea.");
        if (savedMessage.status === "uncertain") throw Error("El canal no confirmó el envío. Revisa el chat antes de repetir.");
      }
      // Only the stored delivery status can end a wait. The optimistic
      // bubble, a failed attempt and a read receipt leave it untouched.
      refreshListNow.current();
      if (!historySignal?.aborted) {
        setActiveMessages((current) =>
          mergeMessages(
            current.filter((message) => message.id !== tempMessage.id),
            [savedMessage],
          ),
        );
      }
      if (mobileInbox && savedMessage.status === "failed") {
        throw new Error("El canal rechazó el mensaje. Revisa la conexión e intenta nuevamente.");
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "No se pudo enviar el mensaje.";
      console.error("Send error", { requestId, reason });
      if (historySignal?.aborted) throw new Error(reason);
      setActiveMessages((current) =>
        current.map((message) => (message.id === tempMessage.id
          ? { ...message, status: "failed", metadata: { requestId, ...replyMetadata, error: reason } }
          : message)),
      );
      throw new Error(reason);
    }
  }, [activeId, assignmentBusy, mobileInbox, replyTo, viewer.name]);

  const replyToMessage = useCallback((message: ChatMessage) => setReplyTo(createMessageReply(message)), []);
  const retryMessage = useCallback((failed: ChatMessage) => {
    void handleSendMessage(failed.content, failed.mediaUrl ?? undefined, failed.messageType, readMessageReply(failed.metadata))
      .catch((error: Error) => setWorkspaceError(error.message));
  }, [handleSendMessage]);

  const handleToggleBot = async () => {
    if (!activeId) {
      return;
    }

    const current = activeConversation?.botEnabled;
    const nextStatus = !current;

    setConversations((previous) =>
      previous.map((conversation) =>
        conversation.id === activeId ? { ...conversation, botEnabled: nextStatus } : conversation,
      ),
    );

    try {
      const response = await fetch(`/api/admin/conversations/${activeId}`, {
        body: JSON.stringify(
          nextStatus
            ? { assignedUserId: null, botEnabled: true, status: "AUTOMATICO" }
            : { botEnabled: false },
        ),
        headers: { "Content-Type": "application/json" },
        method: "PATCH",
      });
      if (!response.ok) { setWorkspaceError((await response.json()).error || 'No se pudo cambiar el estado de Super Bot.'); throw new Error('Control failed'); }
    } catch {
      setConversations((previous) =>
        previous.map((conversation) =>
          conversation.id === activeId ? { ...conversation, botEnabled: Boolean(current) } : conversation,
        ),
      );
    }
  };

  const handleTakeConversation = async () => {
    if (!activeId || assignmentBusy) {
      return;
    }
    const claimed = await claimConversation(activeId);
    if (claimed) {
      if (viewer.isMessagingOwner && claimed.assignedUserId && claimed.assignedUserId !== viewer.id) {
        setJoined({ id: claimed.id, owner: claimed.assignedUserId });
        setAssignmentAnnouncement("Ya puedes responder junto a " + (claimed.assignedUser?.name || "la persona asignada") + ".");
        return;
      }
      setJoined(undefined);
      if (webChat || whatsapp) handleFiltersChange({ status: "", unreadOnly: false, assignedUserId: "" });
      setAssignmentAnnouncement(`Conversación asignada a ${viewer.name}.`);
    }
  };

  const handleResume = async () => {
    if(!activeId || !manual || assignmentBusy) return;
    if(await claimConversation(activeId,"resume")){
      setAssignmentAnnouncement("Superbot atenderá el siguiente mensaje.");
      setRefreshNonce(value=>value+1);
    }
  };

  const finishDialog = useRef<HTMLDialogElement>(null);
  const handleReleaseWebChat = async (outcome?: string) => {
    if (!activeId || !manual || assignmentBusy) return;
    if (await claimConversation(activeId, "release", outcome)) {
      finishDialog.current?.close();
      if (!viewer.isMessagingOwner) handleBackToConversations();
      setAssignmentAnnouncement("Atención finalizada. La próxima consulta quedará en la bandeja.");
      setRefreshNonce(value => value + 1);
    }
  };

  const handleTransferConversation = async (advisorId: string) => {
    if (!activeId || assignmentBusy) return;
    setAssignmentBusy(true);
    try {
      const response = await fetch(`/api/admin/conversations/${activeId}/assignment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "transfer", advisorId }),
      });
      const payload = await response.json().catch(() => null) as Conversation | { error?: string } | null;
      if (!response.ok) {
        const reason = payload && "error" in payload ? payload.error : "No se pudo derivar la conversación.";
        throw new Error(reason || "No se pudo derivar la conversación.");
      }
      applyConversationAssignment(payload as Conversation);
      const recipient = advisorTargets.find((advisor) => advisor.id === advisorId)?.name || "el asesor seleccionado";
      const announcement = `Conversación derivada a ${recipient}.`;
      setAssignmentAnnouncement(announcement);
      if (!viewer.isMessagingOwner) handleBackToConversations();
      setRefreshNonce((value) => value + 1);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "No se pudo derivar la conversación.";
      setWorkspaceError(reason);
      setAssignmentAnnouncement(reason);
    } finally {
      setAssignmentBusy(false);
    }
  };

  const handleBulkTransfer = async (advisorId: string) => {
    if (!selectedConversationIds.length || assignmentBusy || (readOnly && !viewer.isMessagingOwner)) return;
    setAssignmentBusy(true);
    try {
      const response = await fetch(conversationApiBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "transfer", advisorId, conversationIds: selectedConversationIds }),
      });
      const payload = await response.json().catch(() => null) as { transferredIds?: string[]; error?: string } | null;
      if (!response.ok) throw new Error(payload?.error || "No se pudieron derivar las conversaciones.");

      const recipient = advisorTargets.find((advisor) => advisor.id === advisorId)?.name || "el asesor seleccionado";
      const count = payload?.transferredIds?.length ?? selectedConversationIds.length;
      setAssignmentAnnouncement(`${count} ${count === 1 ? "conversación derivada" : "conversaciones derivadas"} a ${recipient}.`);
      setSelectedConversationIds([]);
      setRefreshNonce((value) => value + 1);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "No se pudieron derivar las conversaciones.";
      setWorkspaceError(reason);
      setAssignmentAnnouncement(reason);
    } finally {
      setAssignmentBusy(false);
    }
  };

  const handleCloseConversation = async () => {
    if (!activeId) {
      return;
    }

    const conversationId = activeId;

    setConversations((previous) =>
      previous.map((conversation) =>
        conversation.id === conversationId ? { ...conversation, status: "CERRADO" } : conversation,
      ),
    );
    setActiveId(undefined);
    setActiveMessages([]);
    setMessageTotal(0);
    setMessageHasMore(false);

    const response = await fetch(`/api/admin/conversations/${conversationId}`, {
      body: JSON.stringify({ status: "CERRADO" }),
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    });
    if (!response.ok) { setWorkspaceError((await response.json()).error || 'No se pudo cerrar la conversación.'); setRefreshNonce(value => value + 1); }
  };

  const advisorSend=async(content:string,media?:string,type?:string)=>{
    if(!activeConversation||openId.current!==activeConversation.id||assignmentBusy||whatsappExpired||historyOnly)throw Error("Revisa la conversación activa.");
    await handleSendMessage(content,media,type,null);
  };
  const commercialChannel = webChat || whatsapp;
  const catalogBlocked = historyOnly || assignmentBusy || whatsappExpired;
  const catalogReason = whatsappExpired ? "La ventana de WhatsApp venció. Puedes copiar el enlace."
    : assignmentBusy ? "Actualizando la atención del chat." : "Toma el chat para enviar el catálogo.";
  const products = activeConversation && commercialChannel && !readOnly && (
    <AdvisorCatalog key={activeConversation.id} customer={activeConversation.contact.name}
      chat={{channel:webChat?"WEB":"WHATSAPP", conversationId:activeConversation.id}}
      web={webChat}
      blockedReason={catalogReason} disabled={catalogBlocked} uploadEndpoint={uploadEndpoint}
      send={advisorSend} />
  );
  const onEditQuote = webOwner && !historyOnly && !assignmentBusy ? setQuoteReceipt : undefined;
  const panel = activeConversation && (
    <CustomerPanel key={activeConversation.id} conversation={activeConversation}
      messages={webChat ? activeMessages : undefined} onEditQuote={onEditQuote}>
      {products}
    </CustomerPanel>
  );
  const showAdvisorTools = !historyOnly && commercialChannel;
  const suggestionOpen = Boolean(activeConversation && suggestionChat === activeConversation.id);
  const incomingTurn = activeConversation && lastTurn?.conversationId === activeConversation.id &&
    lastTurn.direction === "INBOUND" && lastTurn.senderType === "CUSTOMER" && lastTurn.status !== "deleted" ? lastTurn : undefined;
  const draftTarget = activeConversation && commercialChannel && incomingTurn && !whatsappExpired &&
    (viewer.isMessagingOwner || activeConversation.assignedUserId === viewer.id) ? {
      channel: whatsapp ? "WHATSAPP" as const : "WEB" as const,
      conversationId: activeConversation.id, messageId: incomingTurn.id, advisor: !viewer.isMessagingOwner,
    } : undefined;
  const adminSuggestion = activeConversation && webChat && !webOwner && !shared && !readOnly && viewer.isMessagingOwner && incomingTurn &&
    <AstraDraft key={incomingTurn.id} channel="WEB" conversationId={activeConversation.id} messageId={incomingTurn.id} />;
  const openFinish = manual ? () => {
    finishDialog.current?.querySelector("form")?.reset();
    finishDialog.current?.showModal();
  } : undefined;
  const brief = activeConversation && !viewer.isMessagingOwner && (
    <ChatBrief key={"brief-" + activeConversation.id} brief={activeConversation.brief}
      turns={activeMessages.slice(-35).filter(m => m.conversationId === activeConversation.id && m.status !== "deleted" && m.status !== "failed")
        .map(m => ({ text: m.content, kind: m.messageType, incoming: m.senderType === "CUSTOMER" }))} />
  );
  const saleTools = activeConversation && showAdvisorTools && <>
    {!readOnly && !viewer.isMessagingOwner && (webOwner || (whatsapp && activeConversation.assignedUserId === viewer.id)) &&
      <ChatPaymentReview channel={whatsapp ? "WHATSAPP" : "WEB"} key={"payment-" + activeConversation.id}
        conversationId={activeConversation.id} lastId={activeMessages.at(-1)?.id} />}
    {!readOnly && manual && <QuoteTask key={"quote-" + activeConversation.id} channel={whatsapp ? "WHATSAPP" : "WEB"}
      conversationId={activeConversation.id} />}
  </>;
  return (
    <div className={`messages-workspace ${wait.scope} ${activeConversation ? "chat-open" : ""}`}>
      <dialog ref={finishDialog} aria-label="Finalizar atención" onCancel={event => { if (assignmentBusy) event.preventDefault(); }}
        style={{ margin: "auto", width: "min(380px, 94vw)", padding: 20, borderRadius: 14 }}>
        <form onSubmit={event => {
          event.preventDefault();
          const tag = new FormData(event.currentTarget).get("outcome");
          void handleReleaseWebChat(typeof tag === "string" && tag ? tag : undefined);
        }}>
          {controlError?.id === activeId && controlError && <p role="alert">{controlError.message}</p>}
          <label>Resultado de la atención
            <select className="input" name="outcome" disabled={assignmentBusy} defaultValue="">
              <option value="">Sin clasificación</option>
              <option>Compró</option><option>Solo interesado</option><option>Compras por mayor</option><option>Seguimiento</option>
            </select>
          </label>
          <button type="submit" className="btn btn-primary" disabled={assignmentBusy}>Finalizar atención</button>
          <button type="button" className="btn btn-outline" disabled={assignmentBusy} onClick={() => finishDialog.current?.close()}>Volver al chat</button>
        </form>
      </dialog>
      {!readOnly && (initialChannel === "WEB" || !initialChannel) && (
        <AdvisorCalls onAnswer={id => {
          handleFiltersChange({ channel: "WEB", status: "", unreadOnly: false, unanswered: false, withoutHuman: false, assignedUserId: "" });
          void handleSelectConversation(id);
          setRefreshNonce(value => value + 1);
        }} />
      )}
      <p aria-live="polite" className="messages-assignment-announcement">
        {assignmentAnnouncement}
      </p>
      {workspaceError ? (
        <div className="messages-workspace-alert" role="alert">
          <TriangleAlert size={18} />
          <span>{workspaceError}</span>
          <button
            aria-label="Cerrar aviso"
            className="icon-btn"
            onClick={() => setWorkspaceError(null)}
            type="button"
          >
            <X size={17} />
          </button>
        </div>
      ) : null}
      <ConversationList
        showWebFilter={!initialChannel}
        activeId={activeId}
        advisorTargets={advisorTargets}
        canBulkTransfer={!filters.webArchive && (viewer.isMessagingOwner || !readOnly)}
        canViewAdvisorInbox={viewer.isMessagingOwner}
        conversations={viewer.isMessagingOwner||filters.unanswered?conversations:[...conversations].sort((a,b)=>{
          const rank=(row:Conversation)=>salesCue(row.brief,row.lastMessage?.direction==="INBOUND"?row.lastMessage.content:"")?.rank??9;
          return rank(a)-rank(b);
        })}
        now={clockNow}
        replyCounts={replyCounts}
        filters={filters}
        hasMore={conversationHasMore}
        loading={loadingConversations}
        loadingMore={loadingMoreConversations}
        onFiltersChange={handleFiltersChange}
        onBulkTransfer={(advisorId) => void handleBulkTransfer(advisorId)}
        onClearSelection={() => setSelectedConversationIds([])}
        onLoadMore={handleLoadMoreConversations}
        onRefresh={() => setRefreshNonce((current) => current + 1)}
        onSelect={handleSelectConversation}
        onToggleSelected={(id) => setSelectedConversationIds((current) => current.includes(id) ? current.filter((selected) => selected !== id) : [...current, id])}
        selectedIds={selectedConversationIds}
        total={conversationTotal}
      />

      {activeConversation ? (
        <>
          <div className="messages-main" data-inbox-channel={webChat ? "web" : undefined} data-compact-chat={compactChat || undefined}>
            <ChatHeader
              advisorTargets={advisorTargets}
              assignmentBusy={assignmentBusy}
              canManageBot={canManageBot && !whatsapp && !webChat}
              conversation={activeConversation}
              now={clockNow}
              readOnly={readOnly}
              onBack={handleBackToConversations}
              onCloseConversation={handleCloseConversation}
              onTakeConversation={handleTakeConversation}
              onTransferConversation={handleTransferConversation}
              onToggleBot={handleToggleBot}
              viewer={viewer}
              mobileTools={compactChat ? {
                onCategories: products ? () => setCategoryChat(activeConversation.id) : undefined,
                onProducts: commercialChannel && !readOnly ? () => drawer.current?.showModal() : undefined,
                onAdvisorTool: showAdvisorTools ? tool => tools.current?.open(tool) : undefined,
                showTemplates: !webChat,
                onSuggestion: draftTarget && !historyOnly ? () => setSuggestionChat(suggestionOpen ? undefined : activeConversation.id) : undefined,
                suggestionOpen,
                onReturn: manual && !readOnly ? handleResume : undefined,
                onFinish: readOnly ? undefined : openFinish,
                busy: assignmentBusy,
                extra: <>{saleTools}{brief}{adminSuggestion}</>,
              } : undefined}
            />

            {!compactChat && brief}
            <ChatTimeline key={`history:${activeConversation.id}`} ref={timeline} rows={visibleMessages} followResize={compactChat}
              autoOlder loadingOlder={loadingOlderMessages}
              onOlder={messageHasMore && !loadingMessages ? handleLoadOlderMessages : undefined}
              empty={loadingMessages ? <div className="messages-list-loader">Cargando mensajes...</div>
                : <div className="empty-state compact"><p>No hay mensajes para los filtros actuales.</p></div>}
              renderMessage={(message) => (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    webReply={canReplyOnWeb}
                    onReply={historyOnly || assignmentBusy || whatsappExpired ? undefined : replyToMessage}
                    onRetry={historyOnly ? undefined : retryMessage}
                    onEditQuote={onEditQuote}
                  />
              )} />

            <div className="chat-count">{activeMessages.length} de {messageTotal} mensajes cargados
              {activeMessages.length > HISTORY_WINDOW_SIZE && <button className="messages-latest" type="button" onClick={() => timeline.current?.showLatest()}>Ir al último</button>}
            </div>
            {whatsapp && whatsappExpired && (
              <p className="messages-channel-notice" role="status">
                La ventana de WhatsApp está cerrada. Espera un nuevo mensaje del cliente para responder.
              </p>
            )}
            {!compactChat && adminSuggestion}
            {controlError?.id===activeConversation.id && <p role="alert" className="desk-error">{controlError.message}</p>}
            {commercialChannel && !readOnly && (!compactChat || !manual) && <div className="desk-line">
              {narrow && !compactChat && <button className="btn btn-outline desk-open" type="button" onClick={() => drawer.current?.showModal()} aria-haspopup="dialog">Productos y ficha</button>}
              <DeskControl manual={manual} automatic={activeConversation.botEnabled} canJoin={canJoin} shared={shared}
                owner={!manual && activeConversation.assignedUserId && activeConversation.assignedUserId !== viewer.id ? activeConversation.assignedUser?.name || "otra persona" : undefined}
                busy={assignmentBusy} onTake={handleTakeConversation} onReturn={handleResume} onFinish={openFinish} />
            </div>}
            {!compactChat && saleTools}
            {showAdvisorTools && <AdvisorTools ref={tools} toolsOnly={compactChat} key={"tools-"+activeConversation.id} chat={{channel:webChat?"WEB":"WHATSAPP",conversationId:activeConversation.id,customer:activeConversation.contact.name,
              incoming:viewer.isMessagingOwner ? activeMessages.findLast(m=>m.conversationId===activeConversation.id&&m.senderType==="CUSTOMER"&&m.status!=="deleted")?.content||"" :
                lastTurn?.conversationId===activeConversation.id && lastTurn.senderType==="CUSTOMER" && lastTurn.status!=="deleted" && lastTurn.direction==="INBOUND" ? lastTurn.content||"" : "",
              advisor:!viewer.isMessagingOwner,disabled:assignmentBusy||whatsappExpired,uploadEndpoint,send:advisorSend}}/>}
            {readOnly ? (
              <p className="messages-channel-notice" role="status">Esta conversación solo está disponible para consulta.</p>
            ) : !historyOnly && (
              <MessageInput
                key={"composer-"+activeId}
                initialDraft={mobileInbox?.drafts.get(activeConversation.id).text}
                onDraftChange={mobileInbox ? text => mobileInbox.drafts.set(activeConversation.id, { text, attachment: null }) : undefined}
                astraDraft={draftTarget}
                showAstraSuggestion={!compactChat || suggestionOpen}
                webTools={canReplyOnWeb ? {
                  incoming: lastTurn?.direction === "INBOUND" && lastTurn.senderType === "CUSTOMER" &&
                    lastTurn.status !== "deleted" && lastTurn.conversationId === activeConversation.id ? lastTurn.content : "",
                } : undefined}
                maxFileSizeMB={canReplyOnWeb ? 12 : undefined}
                maxLength={whatsapp || webChat ? 4096 : undefined}
                disabled={assignmentBusy || whatsappExpired}
                onSendMessage={handleSendMessage}
                replyTo={replyTo}
                replyPhoto={quotedPhoto ? getMediaSource(quotedPhoto) : undefined}
                onCancelReply={() => setReplyTo(null)}
                uploadEndpoint={canReplyOnWeb
                  ? "/asistente/prueba-astra/recursos?chat=" + encodeURIComponent(activeConversation.id)
                  : uploadEndpoint}
              />
            )}
          </div>
          {webChat && !readOnly && quoteReceipt && (
            <WebQuoteEditor key={activeConversation.id + ":" + quoteReceipt} conversationId={activeConversation.id}
              receiptId={quoteReceipt} customer={activeConversation.contact.name} disabled={!webOwner || historyOnly || assignmentBusy}
              onClose={() => setQuoteReceipt(undefined)} send={advisorSend} />
          )}

          {compactChat && categoryChat === activeConversation.id && products && (
            <MobileCategoryCatalog key={"categories:" + categoryChat} disabled={catalogBlocked} blockedReason={catalogReason}
              onClose={() => setCategoryChat(undefined)} send={advisorSend} />
          )}
          {narrow?<dialog ref={drawer} key={activeConversation.id} className="desk-drawer" aria-label="Productos, venta y cliente">
            <button className="btn btn-outline" type="button" onClick={()=>drawer.current?.close()}>Volver al chat</button>
            {panel}
          </dialog>:<DeskSidePanel>{panel}</DeskSidePanel>}
        </>
      ) : (
        <div className="messages-main messages-empty-main">
          <div className="empty-state">
            <MessageCircle size={64} />
            <h2>{filters.channel === "WEB" ? "Chat Web" : filters.channel === "WHATSAPP" ? "WhatsApp oficial" : "Centro de Mensajes"}</h2>
            <p>{activeId && activeId === initialId
              ? loadingConversations ? "Abriendo conversación…" : "No se encontró esta conversación en tu bandeja."
              : filters.channel === "WEB" ? "Selecciona una conversación y pulsa «Tomar chat» para responder desde aquí." : "Selecciona una conversación para ver sus mensajes."}</p>
          </div>
        </div>
      )}
    </div>
  );
}
