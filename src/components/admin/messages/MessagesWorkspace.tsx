"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageCircle, TriangleAlert, X } from "lucide-react";
import { ChatTimeline } from "./ChatTimeline";
import { AdvisorCalls } from "@/components/web-call";
import { HISTORY_WINDOW_SIZE } from "@/lib/history-window";
import { createInboxPoller } from "@/lib/inbox-poller";
import { ChatHeader } from "./ChatHeader";
import { ConversationList, type ConversationFilters } from "./ConversationList";
import { CustomerPanel } from "./CustomerPanel";
import { MessageBubble } from "./MessageBubble";
import { MessageInput } from "./MessageInput";
import { TagButton } from "./InboxBotActions";
import { precedingQuestions } from "@/lib/inbox-history-client";
import type { ChatMessage, Conversation, MessageType } from "@/types/messages";
import { createMessageReply, readMessageReply, type MessageReply } from "@/lib/message-reply";
import { mergeChatMessages } from "@/lib/message-client-dedupe";
import { unreadChanged } from "./use-unread-counts";

const CONVERSATION_PAGE_SIZE = 30;
const MESSAGE_PAGE_SIZE = 60;
const CONVERSATION_POLL_MS = 10000;
const MESSAGE_POLL_MS = 5000;
const TYPING_LEASE_INPUT_THROTTLE_MS = 3000;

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
};

type ConversationsResponse = {
  hasMore: boolean;
  items: Conversation[];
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
  options: { includeTotal?: boolean; signal?: AbortSignal } = {},
) {
  const params = buildConversationParams(filters, page, options.includeTotal);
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

function mergeConversations(base: Conversation[], incoming: Conversation[]) {
  const byId = new Map<string, Conversation>();

  for (const conversation of base) {
    byId.set(conversation.id, conversation);
  }

  for (const conversation of incoming) {
    byId.set(conversation.id, conversation);
  }

  return sortConversations([...byId.values()]);
}

function mergeMessages(base: ChatMessage[], incoming: ChatMessage[]) {
  return mergeChatMessages(base, incoming);
}

function asMessageType(value: string): MessageType {
  const allowedTypes: MessageType[] = ["TEXT", "IMAGE", "VIDEO", "DOCUMENT", "AUDIO", "LOCATION", "CONTACT", "UNKNOWN"];
  return allowedTypes.includes(value as MessageType) ? (value as MessageType) : "TEXT";
}

export function MessagesWorkspace({
  initialChannel = "",
  canManageBot = true,
  conversationApiBase = "/api/admin/conversations",
  readOnly = false,
  uploadEndpoint,
  viewer,
  advisorTargets,
}: {
  initialChannel?: ConversationFilters["channel"];
  canManageBot?: boolean;
  conversationApiBase?: string;
  readOnly?: boolean;
  uploadEndpoint?: string;
  viewer: AssignmentViewer;
  advisorTargets: AdvisorTarget[];
}) {
  const [clockNow, setClockNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), CONVERSATION_POLL_MS);
    return () => window.clearInterval(timer);
  }, []);
  const [filters, setFilters] = useState<ConversationFilters>({ ...DEFAULT_FILTERS, channel: initialChannel });
  const debouncedFilters = useDebouncedValue(filters, 350);
  const messageFilters = useMemo(
    () => ({
      ...DEFAULT_FILTERS,
    }),
    [],
  );

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationPage, setConversationPage] = useState(1);
  const [conversationTotal, setConversationTotal] = useState(0);
  const [conversationHasMore, setConversationHasMore] = useState(false);
  const [activeMessages, setActiveMessages] = useState<ChatMessage[]>([]);
  const questions = useMemo(() => precedingQuestions(activeMessages, m =>
    m.senderType === "CUSTOMER" && m.status !== "deleted" ? m.content : null), [activeMessages]);
  const [activeId, setActiveId] = useState<string | undefined>();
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
  const [assignmentAnnouncement, setAssignmentAnnouncement] = useState("");
  const [selectedConversationIds, setSelectedConversationIds] = useState<string[]>([]);
  const timeline = useRef<ChatTimeline<ChatMessage>>(null);
  const activeMessagesRef = useRef<ChatMessage[]>([]);
  const conversationsRef = useRef<Conversation[]>([]);
  const listController = useRef<AbortController | null>(null);
  const historyController = useRef<AbortController | null>(null);
  const loadedPages = useRef(1);
  const typingLeaseRef = useRef<{
    active: boolean;
    conversationId: string | null;
    lastRenewedAt: number;
  }>({ active: false, conversationId: null, lastRenewedAt: 0 });

  const activeConversation = conversations.find((conversation) => conversation.id === activeId);
  const webChat = activeConversation?.channel === "WEB";
  const webOwner = webChat && activeConversation.assignedUserId === viewer.id && !activeConversation.botEnabled;
  const historyOnly = readOnly || (webChat && !webOwner);
  const whatsapp = activeConversation?.channel === "WHATSAPP";
  const lastTurn = activeMessages.at(-1);
  const whatsappExpired = whatsapp && (!activeConversation.whatsappLastInboundAt ||
    clockNow - new Date(activeConversation.whatsappLastInboundAt).getTime() >= 86_400_000);
  const confirmRead = useCallback(async (id: string) => {
    if (document.visibilityState !== "visible") return;
    const response = await fetch(`/api/admin/conversations/${id}`, {
      body: JSON.stringify({ markAsRead: true }),
      headers: { "Content-Type": "application/json" },
      method: "PATCH",
    });
    if (!response.ok) throw new Error("No se pudo marcar la conversación como leída.");
    setConversations(current => current.map(chat => chat.id === id ? { ...chat, unreadCount: 0 } : chat));
    window.dispatchEvent(new Event(unreadChanged));
  }, []);
  const debouncedConversationKey = useMemo(() => JSON.stringify(debouncedFilters), [debouncedFilters]);

  const postTypingLease = useCallback((conversationId: string, typing: boolean, keepalive = false) => {
    void fetch(`/api/admin/conversations/${conversationId}/typing`, {
      body: JSON.stringify({ typing }),
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      keepalive,
      method: "POST",
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => null) as { ignored?: boolean } | null;
        if (typing && payload?.ignored && typingLeaseRef.current.conversationId === conversationId) {
          typingLeaseRef.current = { active: false, conversationId: null, lastRenewedAt: 0 };
        }
      })
      .catch(() => {
        // This is only an optional, short-lived hold. A later keystroke can
        // retry; never interrupt an adviser composing.
      });
  }, []);

  const updateTypingLease = useCallback((conversationId: string, typing: boolean) => {
    const current = typingLeaseRef.current;

    if (!typing) {
      if (!current.active || current.conversationId !== conversationId) return;
      typingLeaseRef.current = { active: false, conversationId: null, lastRenewedAt: 0 };
      postTypingLease(conversationId, false, true);
      return;
    }

    const now = Date.now();
    if (
      current.active &&
      current.conversationId === conversationId &&
      now - current.lastRenewedAt < TYPING_LEASE_INPUT_THROTTLE_MS
    ) {
      return;
    }

    typingLeaseRef.current = { active: true, conversationId, lastRenewedAt: now };
    postTypingLease(conversationId, true);
  }, [postTypingLease]);

  const handleDraftActivity = useCallback((typing: boolean) => {
    const conversation = activeConversation;
    if (!conversation || conversation.channel !== "TELEGRAM") return;

    if (typing && (!conversation.botEnabled || conversation.status !== "AUTOMATICO")) return;
    updateTypingLease(conversation.id, typing);
  }, [activeConversation, updateTypingLease]);

  // Selection changes and workspace unmounts must release the old chat's
  // lease even if the textarea never receives a blur event.
  useEffect(() => () => {
    if (activeId) {
      updateTypingLease(activeId, false);
    }
  }, [activeId, updateTypingLease]);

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
      setLoadingConversations(true);
      setConversationPage(1);

      try {
        const data = await fetchConversationsPage(filtersSnapshot, 1, conversationApiBase, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setWorkspaceError(null);
        setConversations(data.items);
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

    const refreshList = async () => {
      refreshing = true;
      try {
        const data = await fetchConversationsPage(filtersSnapshot, 1, conversationApiBase, { includeTotal: false, signal: controller.signal });
        if (controller.signal.aborted) return;
        const merged = loadedPages.current === 1 ? data.items : mergeConversations(conversationsRef.current, data.items);
        setConversations(merged);
        setConversationTotal((current) => data.total ?? Math.max(current, merged.length));
        setConversationHasMore(data.hasMore);
      } catch (error) {
        if (!controller.signal.aborted) console.error("Failed to refresh conversations", error);
        return false;
      } finally {
        refreshing = false;
      }
    };
    const intervalMs = filtersSnapshot.channel === "WEB" ? 3000 : CONVERSATION_POLL_MS;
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
    setFilters((current) => ({ ...current, ...nextFilters }));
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
      setConversations((current) => mergeConversations(current, data.items));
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
    setConversations((current) => current.map((conversation) => (
      conversation.id === updated.id
        ? { ...conversation, ...updated, lastMessage: conversation.lastMessage }
        : conversation
    )));
  }, []);

  const claimConversation = useCallback(async (id: string, action: "claim" | "release" = "claim") => {
    setAssignmentBusy(true);
    try {
      const response = await fetch(`/api/admin/conversations/${id}/assignment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const payload = await response.json().catch(() => null) as Conversation | { error?: string } | null;
      if (!response.ok) {
        const reason = payload && "error" in payload ? payload.error : "No se pudo tomar la conversación.";
        throw new Error(reason || "No se pudo tomar la conversación.");
      }
      const claimed = payload as Conversation;
      applyConversationAssignment(claimed);
      return claimed;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Otro asesor ya tomó esta conversación.";
      setWorkspaceError(reason);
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
    // Shared chats still need an atomic claim. History and send routes check current ownership.
    if (!readOnly && target.channel !== "WEB" && !viewer.isMessagingOwner &&
        target.assignedUserId !== viewer.id && !(await claimConversation(id))) return;

    setActiveId(id);
    setLoadingOlderMessages(false);
    setReplyTo(null);
    setActiveMessages([]);
    setMessageTotal(0);
    setMessageHasMore(false);
  };

  const handleBackToConversations = () => {
    setReplyTo(null);
    setActiveId(undefined);
    setActiveMessages([]);
    setMessageTotal(0);
    setMessageHasMore(false);
  };

  const handleSendMessage = useCallback(async (content: string, mediaUrl?: string, type: string = "TEXT", reply: MessageReply | null = replyTo) => {
    if (!activeId || assignmentBusy) {
      return;
    }

    const now = new Date();
    const historySignal = historyController.current?.signal;
    setReplyTo(null);
    const replyMetadata = reply ? { replyTo: reply } : {};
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
      if (historySignal?.aborted) return;
      setActiveMessages((current) =>
        mergeMessages(
          current.filter((message) => message.id !== tempMessage.id),
          [savedMessage],
        ),
      );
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
  }, [activeId, assignmentBusy, replyTo]);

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
      if (webChat) handleFiltersChange({ status: "", unreadOnly: false, assignedUserId: "" });
      setAssignmentAnnouncement(`Conversación asignada a ${viewer.name}.`);
    }
  };

  const handleReleaseWebChat = async () => {
    if (!activeId || !webOwner || assignmentBusy) return;
    if (await claimConversation(activeId, "release")) {
      if (!viewer.isMessagingOwner) handleBackToConversations();
      setAssignmentAnnouncement("Super Bot responderá a la próxima consulta.");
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

  return (
    <div className={`messages-workspace ${activeId ? "chat-open" : ""}`}>
      {!readOnly && (initialChannel === "WEB" || !initialChannel) && (
        <AdvisorCalls onAnswer={id => {
          handleFiltersChange({ channel: "WEB", status: "", unreadOnly: false, assignedUserId: "" });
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
        canBulkTransfer={viewer.isMessagingOwner || !readOnly}
        canViewAdvisorInbox={viewer.isMessagingOwner}
        conversations={conversations}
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
          <div className="messages-main">
            <ChatHeader
              advisorTargets={advisorTargets}
              assignmentBusy={assignmentBusy}
              canManageBot={canManageBot && !whatsapp}
              conversation={activeConversation}
              readOnly={readOnly}
              onBack={handleBackToConversations}
              onCloseConversation={handleCloseConversation}
              onTakeConversation={handleTakeConversation}
              onTransferConversation={handleTransferConversation}
              onToggleBot={handleToggleBot}
              viewer={viewer}
            />

            <ChatTimeline key={`history:${activeConversation.id}`} ref={timeline} rows={activeMessages}
              autoOlder loadingOlder={loadingOlderMessages}
              onOlder={messageHasMore && !loadingMessages ? handleLoadOlderMessages : undefined}
              empty={loadingMessages ? <div className="messages-list-loader">Cargando mensajes...</div>
                : <div className="empty-state compact"><p>No hay mensajes para los filtros actuales.</p></div>}
              renderMessage={(message, index) => (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    teach={!historyOnly && activeConversation.channel === "TELEGRAM" && message.direction === "OUTBOUND" && !!message.content &&
                      !["deleted", "failed", "sending", "cancelled", "queued", "uncertain"].includes(message.status ?? "")
                      ? { channel: "telegram", conversationId: activeConversation.id, admin: viewer.isMessagingOwner,
                          question: questions[index], reply: message.content } : undefined}
                    onReply={historyOnly || webChat ? undefined : replyToMessage}
                    onRetry={historyOnly ? undefined : retryMessage}
                  />
              )} />

            <div className="chat-count">{activeMessages.length} de {messageTotal} mensajes cargados
              {activeMessages.length > HISTORY_WINDOW_SIZE && <button className="messages-latest" type="button" onClick={() => timeline.current?.showLatest()}>Ir al último</button>}
              {viewer.isMessagingOwner && activeConversation.channel==="TELEGRAM" && activeConversation.telegramConnectionId && activeConversation.telegramChatId &&
                <TagButton key={activeConversation.id} target={{channel:"telegram",conversationId:activeConversation.id}}/>}
            </div>
            {activeConversation.channel === "TELEGRAM" ? (
              <p role="status" style={{ margin: '4px 16px', fontSize: 12, color: 'var(--text-muted)' }}>
                {activeConversation.telegramLastInboundAt && clockNow - new Date(activeConversation.telegramLastInboundAt).getTime() < 86400000
                  ? 'Telegram conectado · Respondes desde la cuenta de Super Importaciones.'
                  : 'Telegram: espera un nuevo mensaje del cliente para responder; la ventana de 24 horas terminó.'}
              </p>
            ) : null}
            {whatsapp && (
              <p className="messages-channel-notice" role="status">
                {whatsappExpired
                  ? "La ventana de WhatsApp está cerrada. Espera un nuevo mensaje del cliente para responder."
                  : "WhatsApp oficial · Respondes desde el número de Super Importaciones."}
              </p>
            )}
            {webChat && !readOnly && (
              <div className="web-chat-control">
                <span role="status">{webOwner ? "Tú atiendes · Bot en pausa" :
                  activeConversation.assignedUser ? "Atiende " + activeConversation.assignedUser.name :
                  activeConversation.status === "REQUIERE_ASESOR" ? "Esperando asesor" : "Super Bot activo"}</span>
                <button className={webOwner ? "btn btn-outline" : "btn btn-primary"} type="button"
                  disabled={assignmentBusy} onClick={webOwner ? handleReleaseWebChat : handleTakeConversation}>
                  {webOwner ? "Devolver al bot" : "Tomar chat"}
                </button>
              </div>
            )}
            {readOnly ? (
              <p className="messages-channel-notice" role="status">Esta conversación solo está disponible para consulta.</p>
            ) : !historyOnly && (
              <MessageInput
                key={activeId}
                whatsappDraft={whatsapp && !whatsappExpired && lastTurn?.conversationId === activeConversation.id
                  && lastTurn.direction === "INBOUND" && lastTurn.senderType === "CUSTOMER"
                  && lastTurn.messageType === "TEXT" && lastTurn.status !== "deleted"
                  && (viewer.isMessagingOwner || activeConversation.assignedUserId === viewer.id)
                  ? { conversationId: activeConversation.id, messageId: lastTurn.id } : undefined}
                attachmentsEnabled={!webChat}
                maxLength={whatsapp || webChat ? 4096 : undefined}
                disabled={assignmentBusy || whatsappExpired || (activeConversation.channel === "TELEGRAM" && (!activeConversation.telegramLastInboundAt || clockNow - new Date(activeConversation.telegramLastInboundAt).getTime() >= 86400000))}
                onDraftActivity={handleDraftActivity}
                onSendMessage={handleSendMessage}
                replyTo={replyTo}
                onCancelReply={() => setReplyTo(null)}
                uploadEndpoint={uploadEndpoint}
              />
            )}
          </div>

          <CustomerPanel key={activeConversation.contact.id} conversation={activeConversation} messages={webChat ? activeMessages : undefined} />
        </>
      ) : (
        <div className="messages-main messages-empty-main">
          <div className="empty-state">
            <MessageCircle size={64} />
            <h2>{filters.channel === "WEB" ? "Chat Web" : filters.channel === "WHATSAPP" ? "WhatsApp oficial" : "Centro de Mensajes"}</h2>
            <p>{filters.channel === "WEB" ? "Selecciona una conversación y pulsa «Tomar chat» para responder desde aquí." : "Selecciona una conversación para ver sus mensajes."}</p>
          </div>
        </div>
      )}
    </div>
  );
}
