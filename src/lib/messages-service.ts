import { recognizedMethod } from "./payment-evidence";
import { assignOpenWork, hasPendingWork, pendingWorkMessage } from "./shared-attention";
import { onlineWebFilter } from "./read-web-presence";
import { notifyWebChat, requireWebSession, sendWebMessage } from "./web-chat";
import { webDisplayName, webName } from "./web-contact";
import { activeCustomerChats, legacyWebContactText, withoutLegacyWebContact } from "./web-inbox";
import {inboxSignals,salesPage} from "./desk-priority";
import { quotedOrder,storedWebOrder } from "./web-order";
import { z } from "zod";
import type { ConversationLastMessage } from "@/types/messages";
import { historyPageResponse } from "./history-page-response";
import {inboxCase} from "./after-sales-card";
import { Channel, ConversationState, MessageType, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizePhoneNumber } from "@/lib/utils";
import { triggerPusherEvent } from "@/lib/pusher-server";
import { MessageTransportError } from "./message-transport-error";
import { sendWhatsAppMessage } from "./ycloud-send";
import {
  advisorConversationScope,
  canTransferConversation,
  ConversationAssignmentError,
  isConversationAssignedToAdvisor,
} from "./conversation-assignment";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const LIMA_DATE_SUFFIX = "T00:00:00-05:00";
// Human control persists until an advisor explicitly reactivates Super Bot.

const optionalTrimmedString = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string().optional(),
);

const optionalDateOnly = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string().regex(DATE_ONLY_PATTERN).optional(),
);

const optionalDateTime = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string().datetime().optional(),
);

const optionalBoolean = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  if (value === true || value === "true") {
    return true;
  }

  if (value === false || value === "false") {
    return false;
  }

  return value;
}, z.boolean().optional());

export const getConversationsSchema = z.object({
  search: optionalTrimmedString,
  q: optionalTrimmedString,
  phone: optionalTrimmedString,
  date: optionalDateOnly,
  dateFrom: optionalDateOnly,
  dateTo: optionalDateOnly,
  from: optionalDateTime,
  to: optionalDateTime,
  status: z.nativeEnum(ConversationState).optional(),
  channel: z.nativeEnum(Channel).optional(),
  includeSimulated: optionalBoolean,
  webArchive: optionalBoolean,
  onlineOnly: optionalBoolean,
  unreadOnly: optionalBoolean,
  unanswered: optionalBoolean,
  withoutHuman: optionalBoolean,
  openConversationId: z.string().trim().min(1).max(191).optional(),
  botEnabled: optionalBoolean,
  // Owners may scope the inbox to one advisor (or the unassigned queue).
  // Routes decide whether the current role is allowed to pass this filter.
  assignedUserId: z.string().trim().min(1).max(191).optional(),
  includeTotal: optionalBoolean.default(true),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(60).default(20),
});

export type GetConversationsInput = z.infer<typeof getConversationsSchema>;

export type ConversationAccessScope = {
  /** Set only for an advisor: shared queue plus their own assigned chats. */
  advisorId?: string;
  mobile?: boolean;
  byActivity?: boolean;
};

/**
 * The primary inbox contains conversations the automation or an active owner
 * is handling. Human-review work is intentionally isolated in Pendientes so a
 * bot miss cannot be lost among ordinary incoming chats.
 */
export function conversationInboxStatusFilter(status: ConversationState | undefined): Prisma.ConversationWhereInput {
  return status
    ? { status }
    : { status: { not: "REQUIERE_ASESOR" } };
}

export const getConversationMessagesSchema = z.object({
  conversationId: z.string().min(1),
  q: optionalTrimmedString,
  date: optionalDateOnly,
  dateFrom: optionalDateOnly,
  dateTo: optionalDateOnly,
  from: optionalDateTime,
  to: optionalDateTime,
  before: optionalDateTime,
  beforeId: optionalTrimmedString,
  after: optionalDateTime,
  afterId: optionalTrimmedString,
  limit: z.coerce.number().int().positive().max(100).default(50),
});

export type GetConversationMessagesInput = z.infer<typeof getConversationMessagesSchema>;

export const incomingMessageSchema = z.object({
  channel: z.nativeEnum(Channel),
  externalContactId: z.string().min(1).max(120),
  phone: z.string().max(32).optional(),
  name: z.string().max(180),
  externalMessageId: z.string().min(1).max(120),
  type: z.nativeEnum(MessageType).default("UNKNOWN"),
  content: z.string(),
  mediaUrl: z.string().url().optional().nullable(),
  timestamp: z.string().datetime(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

export type IncomingMessageInput = z.infer<typeof incomingMessageSchema>;

type MessageDateFilterInput = Pick<
  GetConversationsInput,
  "date" | "dateFrom" | "dateTo" | "from" | "to"
>;

type DateRange = Prisma.DateTimeFilter<"ChatMessage">;

export function normalizeMessagePhone(value: string | null | undefined) {
  return normalizePhoneNumber(value);
}

export const UNASSIGNED_ADVISOR_FILTER = "__unassigned__";

function dateOnlyStart(value: string) {
  return new Date(`${value}${LIMA_DATE_SUFFIX}`);
}

function dateOnlyEndExclusive(value: string) {
  const end = dateOnlyStart(value);
  end.setUTCDate(end.getUTCDate() + 1);
  return end;
}

function parseDateTime(value: string | undefined) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function buildMessageDateRange(input: MessageDateFilterInput) {
  const range: DateRange = {};

  if (input.date) {
    range.gte = dateOnlyStart(input.date);
    range.lt = dateOnlyEndExclusive(input.date);
    return range;
  }

  if (input.dateFrom) {
    range.gte = dateOnlyStart(input.dateFrom);
  }

  if (input.dateTo) {
    range.lt = dateOnlyEndExclusive(input.dateTo);
  }

  const from = parseDateTime(input.from);
  const to = parseDateTime(input.to);

  if (from) {
    range.gte = from;
  }

  if (to) {
    range.lte = to;
  }

  return Object.keys(range).length ? range : null;
}

function buildMessageFilter(input: MessageDateFilterInput & { q?: string }) {
  const where: Prisma.ChatMessageWhereInput = {};
  const dateRange = buildMessageDateRange(input);

  if (input.q) {
    where.content = { contains: input.q, mode: "insensitive" };
  }

  if (dateRange) {
    where.createdAt = dateRange;
  }

  return Object.keys(where).length ? where : null;
}

function buildContactSearch(search: string) {
  const normalizedPhone = /^[+\d\s()-]+$/.test(search) ? normalizeMessagePhone(search) : null;
  const conditions: Prisma.ChatContactWhereInput[] = [
    { name: { contains: search, mode: "insensitive" } },
    { phone: { contains: search } },
  ];

  if (normalizedPhone) {
    conditions.push(
      { phoneNormalized: { contains: normalizedPhone } },
      { channel: { not: "WEB" }, externalId: { contains: normalizedPhone } },
    );
  }

  return conditions;
}

function buildPhoneSearch(phone: string) {
  const normalizedPhone = normalizeMessagePhone(phone);
  const conditions: Prisma.ChatContactWhereInput[] = [{ phone: { contains: phone } }];

  if (normalizedPhone) {
    conditions.push(
      { phoneNormalized: { contains: normalizedPhone } },
      { channel: { not: "WEB" }, externalId: { contains: normalizedPhone } },
    );
  }

  return conditions;
}

export async function getConversations(
  input: GetConversationsInput,
  scope: ConversationAccessScope = {},
) {
  const {
    search,
    q,
    phone,
    date,
    dateFrom,
    dateTo,
    from,
    to,
    status,
    channel,
    includeSimulated,
    unreadOnly,
    unanswered,
    botEnabled,
    assignedUserId,
    includeTotal,
    page,
    limit,
  } = input;

  const where: Prisma.ConversationWhereInput = {};
  const and: Prisma.ConversationWhereInput[] = [{ channel: { not: "TELEGRAM" } }];

  const inboxFilter: Prisma.ConversationWhereInput = input.webArchive && channel === "WEB" && !scope.advisorId
    ? { webInboxPhone: null }
    : includeSimulated
      ? { OR: [activeCustomerChats, { contact: { is: { externalId: { startsWith: "SIMULATOR:" } } } }] }
      : activeCustomerChats;
  and.push(inboxFilter);

  if (!includeSimulated) {
    and.push({
      contact: { is: { OR: [{ externalId: null }, { NOT: { externalId: { startsWith: "SIMULATOR:" } } }] } },
    });
  }

  if (scope.advisorId) {
    and.push(advisorConversationScope(scope.advisorId));
  }

  if (search) {
    and.push({
      contact: {
        is: {
          OR: buildContactSearch(search),
        },
      },
    });
  }

  if (phone) {
    and.push({
      contact: {
        is: {
          OR: buildPhoneSearch(phone),
        },
      },
    });
  }

  const messageFilter = buildMessageFilter({ q, date, dateFrom, dateTo, from, to });
  if (messageFilter) {
    and.push({ messages: { some: messageFilter } });
  }

  if (and.length) {
    where.AND = and;
  }

  if (channel) {
    where.channel = channel;
  }

  if (botEnabled !== undefined) {
    where.botEnabled = botEnabled;
  }

  // Count the entire authorized search, including handoffs and already-read
  // conversations. Selecting an adviser must not change the other team totals.
  const replyScope: Prisma.ConversationWhereInput = { ...where, replyPendingSince: { not: null } };
  // First human contact is independent of the current wait, owner and bot.
  // Search terms stay in AND so they cannot hide an earlier staff reply.
  if (input.withoutHuman) {
    where.messages = {
      some: { direction: "INBOUND", senderType: "CUSTOMER", OR: [{ status: null }, { status: { not: "deleted" } }] },
      none: { direction: "OUTBOUND", senderType: "AGENT", OR: [
        { status: { in: ["sent", "delivered", "read"] } }, { status: null },
      ] },
    };
    where.webCalls = { none: { answeredAt: { not: null } } };
  }
  if (unanswered) {
    where.replyPendingSince = { not: null };
  } else {
    if (unreadOnly) where.unreadCount = { gt: 0 };
    if (status) where.status = status;
    else if (!input.onlineOnly && !assignedUserId && channel !== "WEB") {
      where.AND = [...and, { OR: [{ channel: "WHATSAPP" }, conversationInboxStatusFilter(status)] }];
    }
  }

  if (assignedUserId === UNASSIGNED_ADVISOR_FILTER) {
    where.assignedUserId = null;
  } else if (assignedUserId) {
    where.assignedUserId = assignedUserId;
  }

  // Keep the authorized open thread accessible after its customer disconnects.
  // Presence only narrows the paginated results, never access to a chat.
  const listWhere = input.onlineOnly
    ? { ...where, AND: [...and, onlineWebFilter(new Date())] }
    : where;
  const skip = (page - 1) * limit;

  const signals=!scope.mobile && scope.advisorId && (channel==="WEB"||channel==="WHATSAPP")
    ? await inboxSignals(channel).catch(()=>undefined):undefined;
  const [listTotal, groups, fetchedConversations] = await Promise.all([
    includeTotal && (!unanswered || input.onlineOnly) ? prisma.conversation.count({ where: listWhere }) : Promise.resolve(null),
    page === 1 || (includeTotal && unanswered) ? prisma.conversation.groupBy({
      by: ["assignedUserId"], where: replyScope, _count: { _all: true },
    }) : [],
    signals?.size && !unanswered ? salesPage(listWhere,skip,includeTotal?limit:limit+1,signals) : prisma.conversation.findMany({
      where: listWhere,
      include: {
        contact: true,
        assignedUser: { select: { id: true, name: true, email: true } },
      },
      orderBy: unanswered && !scope.byActivity
        ? [{ replyPendingSince: "asc" }, { lastMessageAt: "desc" }, { id: "desc" }]
        : [{ lastMessageAt: "desc" }, { id: "desc" }],
      skip,
      take: includeTotal ? limit : limit + 1,
    }),
  ]);

  const replyTotal = groups.reduce((sum, group) => sum + group._count._all, 0);
  const byAdvisor = Object.fromEntries(groups.map(group => [group.assignedUserId ?? UNASSIGNED_ADVISOR_FILTER, group._count._all]));
  const total = unanswered && includeTotal && !input.onlineOnly
    ? (assignedUserId ? byAdvisor[assignedUserId] ?? 0 : replyTotal)
    : listTotal;
  const hasMore = includeTotal
    ? skip + fetchedConversations.length < (total ?? 0)
    : fetchedConversations.length > limit;
  const visible = hasMore && !includeTotal
    ? fetchedConversations.slice(0, limit)
    : fetchedConversations;

  // Keep the open chat available after a reply removes it from the filtered
  // list. Apply the same access, search, channel and owner constraints.
  const open = (input.onlineOnly || unanswered || channel === "WHATSAPP" || channel === "WEB") && page === 1 && input.openConversationId &&
    !visible.some(row => row.id === input.openConversationId)
    ? await prisma.conversation.findFirst({
        where: { ...where, replyPendingSince: undefined, id: input.openConversationId,
          ...(input.withoutHuman ? { messages: undefined, webCalls: undefined } : {}),
          // An order can point to a historical web thread. Only the exact
          // linked thread may bypass the active-phone list filter.
          ...(channel === "WEB" && !input.webArchive ? { AND: and.filter(rule => rule !== inboxFilter) } : {}),
          // Reading and taking a chat change these flags while it is open.
          ...(scope.advisorId && (channel==="WEB" || channel==="WHATSAPP")
            ? {unreadCount:undefined,status:undefined,botEnabled:undefined} : {}),
        },
        include: { contact: true, assignedUser: { select: { id: true, name: true, email: true } } },
      })
    : null;
  const conversations = open ? [...visible, open] : visible;

  // Prisma's batched relation take: 1 can read every message in every chat
  // before slicing in memory. Use the existing (conversationId, createdAt, id)
  // index for a single top row per authorized conversation instead.
  type Preview = ConversationLastMessage & { conversationId: string; lastInbound: Date | null };
  const previews = conversations.length ? await prisma.$queryRaw<Preview[]>(Prisma.sql`
    SELECT m."conversationId", m.id, m.content, m.direction::text, m."messageType"::text,
           m."senderType"::text, m."createdAt",
           CASE WHEN c.channel = 'WHATSAPP' THEN (
             SELECT i."createdAt" FROM "ChatMessage" i WHERE i."conversationId" = c.id
               AND i.direction = 'INBOUND' AND i."senderType" = 'CUSTOMER'
             ORDER BY i."createdAt" DESC, i.id DESC LIMIT 1
           ) END AS "lastInbound"
    FROM "Conversation" c
    CROSS JOIN LATERAL (
      SELECT id, "conversationId", content, direction, "messageType", "senderType", "createdAt"
      FROM "ChatMessage" WHERE "conversationId" = c.id
        AND NOT (status IS NOT DISTINCT FROM 'deleted' AND "senderType" = 'CUSTOMER'
          AND starts_with(id, 'shop:') AND content = ${legacyWebContactText})
        ${scope.mobile && unanswered ? Prisma.sql`AND direction = 'INBOUND' AND "senderType" = 'CUSTOMER'` : Prisma.empty}
      ORDER BY "createdAt" DESC, id DESC LIMIT 1
    ) m
    WHERE c.id IN (${Prisma.join(conversations.map(row => row.id))})
    ${scope.advisorId ? Prisma.sql`AND (c."assignedUserId" = ${scope.advisorId}
      OR (c."assignedUserId" IS NULL AND (c.channel <> 'WEB'
        OR (starts_with(c.id, 'web_') AND (c.status = 'REQUIERE_ASESOR' OR
          (c.status = 'ESPERANDO_CLIENTE' AND c."botEnabled" AND EXISTS (
            SELECT 1 FROM "ChatMessage" q WHERE q."conversationId"=c.id AND (
              (q."senderType"='BOT' AND q.direction='OUTBOUND' AND q.status='sent' AND starts_with(q.id,'astra-web-'))
              OR (q."senderType"='CUSTOMER' AND q.direction='INBOUND' AND starts_with(q.id,'shop:'))
            )
          )))))))` : Prisma.empty}
  `) : [];
  const latest = new Map(previews.map(({ conversationId, lastInbound, ...lastMessage }) =>
    [conversationId, { lastInbound, lastMessage }]));

  const withPreview = (conversation: typeof conversations[number]) => ({
    ...conversation,
    ...(signals?.has(conversation.id)&&conversation.status!=="CERRADO"?{brief:signals.get(conversation.id)}:{}),
    lastMessage: latest.get(conversation.id)?.lastMessage ?? null,
    ...(conversation.channel === "WHATSAPP" ? { whatsappLastInboundAt: latest.get(conversation.id)?.lastInbound ?? null } : {}),
  });
  return {
    items: visible.map(withPreview),
    openConversation: open ? withPreview(open) : undefined,
    total: total ?? undefined,
    replyCounts: page === 1 ? {
      total: (scope.mobile || scope.advisorId) && assignedUserId ? byAdvisor[assignedUserId] ?? 0 : replyTotal,
      byAdvisor: scope.advisorId || scope.mobile ? undefined : byAdvisor,
    } : undefined,
    page,
    totalPages: total === null ? undefined : Math.ceil(total / limit),
    hasMore,
  };
}

export async function getConversation(id: string) {
  return prisma.conversation.findUnique({
    where: { id },
    include: {
      contact: true,
      assignedUser: { select: { id: true, name: true, email: true } },
    },
  });
}

/**
 * Simulated conversations are a supervision tool, not customer work. Keep
 * this check close to the message service so every advisor-facing endpoint
 * can apply the same scope even when a conversation ID is guessed directly.
 */
export async function isAdvisorConversationAccessible(id: string, advisorId: string, channel?: Channel) {
  const conversation = await prisma.conversation.findFirst({
    where: { id, AND: [advisorConversationScope(advisorId)] },
    select: { channel: true, status: true, assignedUserId: true, contact: { select: { externalId: true } } },
  });

  return Boolean(
    conversation &&
      (!channel || conversation.channel === channel) &&
      conversation.channel !== "TELEGRAM" &&
      !conversation.contact.externalId?.startsWith("SIMULATOR:") &&
      isConversationAssignedToAdvisor(conversation.assignedUserId, advisorId),
  );
}

const assignmentInclude = {
  contact: true,
  assignedUser: { select: { id: true, name: true, email: true } },
} as const;

async function assignmentConversation(id: string) {
  return prisma.conversation.findUnique({ where: { id }, include: assignmentInclude });
}

function requireCustomerConversation<T extends { contact: { externalId: string | null } }>(conversation: T | null) {
  if (!conversation || conversation.contact.externalId?.startsWith("SIMULATOR:")) {
    throw new ConversationAssignmentError("Conversación no encontrada.");
  }
  return conversation;
}

/**
 * Opening history never takes ownership. An explicit claim pauses automation.
 */
export async function claimConversation(
  id: string,
  advisorId: string,
  { admin = false }: { admin?: boolean } = {},
) {
  const existing = requireCustomerConversation(await assignmentConversation(id));
  const web = existing.channel === "WEB";
  if (existing.assignedUserId === advisorId && !existing.botEnabled) return existing;
  if (!web && existing.channel !== "WHATSAPP") throw new ConversationAssignmentError("Canal no disponible.");
  if (existing.assignedUserId && existing.assignedUserId !== advisorId) {
    // Joining a manual chat keeps the advisor, unread state and open work intact.
    if (admin && !existing.botEnabled && existing.status !== "CERRADO") {
      if (web) await requireWebSession(id);
      return existing;
    }
    throw new ConversationAssignmentError("Otra persona acaba de tomar esta conversación.", 409);
  }
  if (web && !admin && !await isAdvisorConversationAccessible(id, advisorId, "WEB"))
    throw new ConversationAssignmentError("Chat web no disponible.");

  if (web) await requireWebSession(id);
  const claimed = await prisma.$transaction(async tx => {
    const result = await tx.conversation.updateMany({
      where: { id, assignedUserId: existing.assignedUserId, ...(web ? { status: existing.status } : {}),
        ...(web && !admin ? { AND: [advisorConversationScope(advisorId)] } : {}) },
      data: { botEnabled: false, status: "ATENDIENDO", assignedUserId: advisorId, unreadCount: 0, lastReadAt: new Date() },
    });
    if (result.count) await assignOpenWork(tx, web ? "WEB" : "WHATSAPP", [id], advisorId);
    return result;
  });

  if (!claimed.count) {
    const current = await assignmentConversation(id);
    if (current?.assignedUserId === advisorId) return current;
    throw new ConversationAssignmentError("Otro asesor acaba de tomar esta conversación.", 409);
  }

  if (web) notifyWebChat(id);
  return requireCustomerConversation(await assignmentConversation(id));
}

export async function resumeChat(id:string,agentId:string) {
  const chat = requireCustomerConversation(await assignmentConversation(id));
  if (!["WEB","WHATSAPP"].includes(chat.channel) || chat.assignedUserId !== agentId || chat.botEnabled)
    throw new ConversationAssignmentError("Ya no tienes asignado este chat.",409);
  const required = chat.channel==="WEB" ? ["WEB"] : ["WHATSAPP","WHATSAPP_VENTAS"];
  const active = await prisma.astraDeliveryChannel.count({where:{channel:{in:required},enabledFrom:{lte:new Date()}}});
  if (active!==required.length) throw new ConversationAssignmentError("Activa primero Superbot para este canal en el centro de entrenamiento.",409);
  return finishLocalChat(id, agentId, true, undefined, chat.lastMessageAt);
}

export async function releaseWebChat(id: string, agentId: string, outcome?: string) {
  return finishLocalChat(id, agentId, false, outcome);
}

async function finishLocalChat(id: string, agentId: string, resume: boolean, outcome?: string, lastMessageAt?: Date) {
  const channel = await prisma.$transaction(async tx => {
    const [chat] = await tx.$queryRaw<{ channel: "WEB" | "WHATSAPP" }[]>`
      SELECT channel FROM "Conversation" WHERE id=${id} AND "assignedUserId"=${agentId}
        AND channel IN ('WEB','WHATSAPP') AND NOT "botEnabled" FOR UPDATE`;
    if (!chat) throw new ConversationAssignmentError("Ya no tienes asignado este chat.", 409);
    if (!resume && await hasPendingWork(tx, chat.channel, id))
      throw new ConversationAssignmentError(pendingWorkMessage, 409);
    const result = await tx.conversation.updateMany({
      where: { id, assignedUserId: agentId, botEnabled: false, lastMessageAt,
        messages: { none: { direction: "OUTBOUND", senderType: "AGENT", status: { in: ["pending", "sending"] } } } },
      data: { assignedUserId: null, botEnabled: resume, status: "ESPERANDO_CLIENTE" },
    });
    if (!result.count) throw new ConversationAssignmentError("El chat cambió o hay un envío en curso. Revísalo antes de finalizar.", 409);
    await assignOpenWork(tx, chat.channel, [id], null);
    if (outcome) await tx.$executeRaw`
      UPDATE "ChatContact" AS contact
      SET tags = array_append(contact.tags, ${outcome}), "updatedAt" = NOW()
      FROM "Conversation" AS chat
      WHERE chat.id = ${id} AND chat."contactId" = contact.id
        AND NOT (${outcome} = ANY(contact.tags))
    `;
    return chat.channel;
  });
  if (channel === "WEB") notifyWebChat(id);
  return { id, assignedUser: null, assignedUserId: null, botEnabled: resume, status: "ESPERANDO_CLIENTE" };
}

export async function getAssignableAdvisors() {
  return prisma.user.findMany({
    where: { role: "ASESOR" },
    orderBy: [{ name: "asc" }, { email: "asc" }],
    select: { id: true, name: true },
  });
}

/**
 * Transfers an owned chat without exposing it to the rest of the team. The
 * conditional write refuses a handoff while a human message is in flight.
 */
export async function transferConversation(
  id: string,
  targetAdvisorId: string,
  actor: { id: string; isMessagingOwner: boolean },
) {
  const target = await prisma.user.findUnique({
    where: { id: targetAdvisorId },
    select: { id: true, role: true },
  });
  if (target?.role !== "ASESOR") {
    throw new ConversationAssignmentError("Selecciona un asesor válido.", 409);
  }

  const existing = requireCustomerConversation(await assignmentConversation(id));
  if (!canTransferConversation({
    assignedUserId: existing.assignedUserId,
    actorId: actor.id,
    isMessagingOwner: actor.isMessagingOwner,
  })) {
    throw new ConversationAssignmentError("Conversación no encontrada.");
  }
  if (existing.assignedUserId === targetAdvisorId) return existing;

  if (existing.channel === "WEB") await requireWebSession(id);
  const transferred = await prisma.$transaction(async tx => {
    const result = await tx.conversation.updateMany({
    where: {
      id,
      assignedUserId: existing.assignedUserId,
      messages: {
        none: {
          direction: "OUTBOUND",
          senderType: "AGENT",
          status: { in: ["pending", "sending"] },
        },
      },
    },
    data: {
      assignedUserId: targetAdvisorId,
      botEnabled: false, status: "ATENDIENDO",
      // The recipient sees the handoff as work awaiting review.
      unreadCount: Math.max(existing.unreadCount, 1),
      lastReadAt: null,
    },
    });
    if (result.count) await assignOpenWork(tx, existing.channel === "WEB" ? "WEB" : "WHATSAPP", [id], targetAdvisorId);
    return result;
  });

  if (!transferred.count) {
    const current = await assignmentConversation(id);
    if (current?.assignedUserId !== existing.assignedUserId) {
      throw new ConversationAssignmentError("La asignación cambió. Actualiza la bandeja.", 409);
    }
    throw new ConversationAssignmentError("Espera que termine el mensaje en envío antes de derivar el chat.", 409);
  }

  if (existing.channel === "WEB") notifyWebChat(id);
  return requireCustomerConversation(await assignmentConversation(id));
}

/**
 * Transfer a deliberate selection as one all-or-nothing operation. Advisors
 * can only hand off chats they currently own; messaging owners can rebalance
 * any customer chat. Conditional writes preserve that rule if another user
 * changes an assignment while the selection dialog is open.
 */
export async function transferConversations(
  ids: string[],
  targetAdvisorId: string,
  actor: { id: string; isMessagingOwner: boolean },
) {
  const uniqueIds = [...new Set(ids)];
  if (!uniqueIds.length) {
    throw new ConversationAssignmentError("Selecciona al menos una conversación.", 409);
  }

  const target = await prisma.user.findUnique({
    where: { id: targetAdvisorId },
    select: { id: true, role: true },
  });
  if (target?.role !== "ASESOR") {
    throw new ConversationAssignmentError("Selecciona un asesor válido.", 409);
  }

  const result = await prisma.$transaction(async (tx) => {
    const conversations = await tx.conversation.findMany({
      where: { id: { in: uniqueIds } },
      include: { contact: { select: { externalId: true } } },
    });
    if (conversations.length !== uniqueIds.length) {
      throw new ConversationAssignmentError("Una o más conversaciones ya no están disponibles.");
    }
    if (conversations.some((conversation) => conversation.contact.externalId?.startsWith("SIMULATOR:"))) {
      throw new ConversationAssignmentError("Las conversaciones de simulación no se pueden derivar.");
    }
    if (conversations.some((conversation) => !canTransferConversation({
      assignedUserId: conversation.assignedUserId,
      actorId: actor.id,
      isMessagingOwner: actor.isMessagingOwner,
    }))) {
      throw new ConversationAssignmentError("Solo puedes derivar conversaciones asignadas a ti.");
    }

    const changing = conversations.filter((row) => row.assignedUserId !== targetAdvisorId);
    if (!changing.length) return { transferredIds: uniqueIds, advisorId: targetAdvisorId };
    const webIds = changing.filter(row => row.channel === "WEB").map(row => row.id);
    for (const id of webIds) await requireWebSession(id, tx);
    const eligibility = changing.map(({ id, assignedUserId }) => ({ id, assignedUserId }));
    const result = await tx.conversation.updateMany({
      where: {
        OR: eligibility,
        messages: {
          none: {
            direction: "OUTBOUND",
            senderType: "AGENT",
            status: { in: ["pending", "sending"] },
          },
        },
      },
      data: {
        assignedUserId: targetAdvisorId, botEnabled: false, status: "ATENDIENDO",
        lastReadAt: null,
      },
    });
    if (result.count !== changing.length) {
      throw new ConversationAssignmentError("Una conversación cambió o tiene un mensaje en envío. Actualiza la bandeja.", 409);
    }

    await assignOpenWork(tx, "WEB", webIds, targetAdvisorId);
    await assignOpenWork(tx, "WHATSAPP", changing.filter(row => row.channel === "WHATSAPP").map(row => row.id), targetAdvisorId);
    await tx.conversation.updateMany({
      where: { id: { in: changing.map(({ id }) => id) }, unreadCount: 0 },
      data: { unreadCount: 1 },
    });
    return { transferredIds: uniqueIds, advisorId: targetAdvisorId };
  });
  result.transferredIds.forEach(notifyWebChat);
  return result;
}

export async function getConversationMessages(input: GetConversationMessagesInput, knownPage: string | null) {
  const parsed = getConversationMessagesSchema.parse(input);
  const {
    conversationId,
    q,
    date,
    dateFrom,
    dateTo,
    from,
    to,
    before,
    beforeId,
    after,
    limit,
  } = parsed;
  const baseWhere: Prisma.ChatMessageWhereInput = { conversationId, ...withoutLegacyWebContact };
  const dateRange = buildMessageDateRange({ date, dateFrom, dateTo, from, to });

  if (q) {
    baseWhere.content = { contains: q, mode: "insensitive" };
  }

  if (dateRange) {
    baseWhere.createdAt = dateRange;
  }

  const where: Prisma.ChatMessageWhereInput = { ...baseWhere };
  const cursorDate = parseDateTime(after || before);

  if (cursorDate) {
    if (after) {
      where.AND = [{ createdAt: { gte: cursorDate } }];
    } else {
      const sameTimestampCursor = beforeId
        ? [{ createdAt: cursorDate, id: { lt: beforeId } }]
        : [];

      where.AND = [
        {
          OR: [{ createdAt: { lt: cursorDate } }, ...sameTimestampCursor],
        },
      ];
    }
  }

  const order: Prisma.SortOrder = after ? "asc" : "desc";

  const rows = await prisma.chatMessage.findMany({
    where,
    orderBy: [{ createdAt: order }, { id: order }],
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const pageRows = rows.slice(0, limit);
  const items = after ? pageRows : pageRows.reverse();
  const receipts=items.filter(m=>m.senderType==="CUSTOMER" && m.externalMessageId?.startsWith("shop:") &&
    m.metadata && typeof m.metadata==="object" && "webOrder" in m.metadata);
  const sales=receipts.length?await prisma.astraSale.findMany({
    where:{channel:"WEB",conversationId,receiptId:{in:receipts.map(m=>m.id)}},
    select:{receiptId:true,paymentReportedAt:true,reportedMethod:true,
      proofs:{where:{kind:"IMAGE"},select:{detectedMethod:true,receiptDetails:true,messageId:true},orderBy:{receivedAt:"desc"},take:5},
      order:{select:{status:true,isTest:true,orderNumber:true,total:true}},
      handoff:{select:{kind:true,shippingCents:true,closedAt:true}}}
  }):[];
  const labels=new Map(sales.map(({receiptId,order,paymentReportedAt,proofs,reportedMethod,handoff})=>[receiptId,
    order.isTest?"Prueba interna · No despachar":order.status==="CANCELED"?"Cancelado":
    order.status==="PENDING"?(paymentReportedAt?"Abono por verificar"+
      (reportedMethod?" · Cliente indica "+reportedMethod:"")+
      (recognizedMethod(proofs[0])?" · Posible "+recognizedMethod(proofs[0])+" en la foto":""):
      handoff?.kind==="shipping"&&!handoff.closedAt?"Envío por cotizar":"Pendiente de pago"):
    ({FAILED:"Fallido",PAID:"Pagado",SHIPPED:"Enviado",DELIVERED:"Entregado"})[order.status]]));
  const codes=Array.from(new Set(items.flatMap(m=>{
    const data=inboxCase(m);
    return data?[data.code]:[];
  })));
  const products=codes.length?await prisma.product.findMany({where:{code:{in:codes,mode:"insensitive"}},select:{name:true,code:true}}):[];

  return historyPageResponse({
    items:products.length || sales.length?items.map(m=>{
      const linked=m.messageType==="IMAGE" && sales.find(s=>s.proofs.some(p=>p.messageId===m.id));
      if(linked){
        const method=recognizedMethod(linked.proofs.find(p=>p.messageId===m.id));
        return {...m,content:"Archivo del pedido "+linked.order.orderNumber+(method?" · Posible "+method:"")};
      }
      if(labels.has(m.id)){
        const sale=sales.find(s=>s.receiptId===m.id);
        const order=sale?.handoff?.kind==="shipping"?quotedOrder(storedWebOrder(m.metadata),sale.handoff):undefined;
        const finalOrder=order && order.shippingPending===false && order.number===sale?.order.orderNumber &&
          order.totalCents===Math.round(Number(sale.order.total)*100) ? order : undefined;
        return {...m,orderLabel:labels.get(m.id),canEditOrderQuote:!!sale && !sale.order.isTest,
          ...(finalOrder?{metadata:{...m.metadata as Prisma.JsonObject,webOrder:finalOrder}}:{})};
      }
      const data=inboxCase(m);
      return data?{...m,caseProduct:products.find(p=>p.code.toUpperCase()===data.code.toUpperCase())?.name}:m;
    }):items,
    hasMore: after ? false : hasMore,
    nextBeforeId: items[0]?.id ?? null,
    latestId: items[items.length - 1]?.id ?? null,
    nextBefore: items[0]?.createdAt.toISOString() ?? null,
    latestAt: items[items.length - 1]?.createdAt.toISOString() ?? null,
  }, async () => !cursorDate && !hasMore ? items.length : prisma.chatMessage.count({ where: baseWhere }), knownPage);
}

const sendMessageSchema = z.object({
  replyToMessageId: z.string().trim().min(1).optional(),
  content: z.string().trim(),
  type: z.nativeEnum(MessageType).default("TEXT"),
  mediaUrl: z.string().min(1).optional(),
  requestId: z.string().uuid(),
}).refine(message => message.content.length > 0 || (message.type === "IMAGE" && !!message.mediaUrl), {
  path: ["content"], message: "Escribe un mensaje o adjunta una imagen.",
});

export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export type SendInternalMessageOptions = {
  agentName?: string;
  /** Only the authenticated message center can authorize shared replies. */
  admin?: boolean;
  onWebMessageSent?: (messageId: string) => void;
};

export { MessageTransportError };

export async function sendInternalMessage(
  conversationId: string,
  input: SendMessageInput,
  agentId: string,
  options: SendInternalMessageOptions = {},
) {
  const parsed = sendMessageSchema.parse(input);
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { contact: true },
  });

  if (!conversation) throw new Error("Conversation not found");
  if (conversation.contact.externalId?.startsWith("SIMULATOR:")) {
    throw new MessageTransportError("No se puede enviar un mensaje real a un contacto de simulación.", 400);
  }
  // Keep the actual sender separate from the assignment checked under lock.
  const expectedAssigneeId = options.admin
    ? conversation.assignedUserId ?? agentId
    : agentId;
  if (conversation.channel === "WEB") return sendWebMessage(
    conversationId, parsed, agentId, options.onWebMessageSent, options.agentName, expectedAssigneeId,
  );
  if (conversation.channel === "WHATSAPP") {
    return sendWhatsAppMessage(conversation, parsed, agentId, expectedAssigneeId);
  }
  throw new MessageTransportError("Este canal ya no tiene un transporte de envío conectado.");
}

const updateConversationSchema = z.object({
  status: z.nativeEnum(ConversationState).optional(),
  botEnabled: z.boolean().optional(),
  assignedUserId: z.string().nullable().optional(),
  markAsRead: z.boolean().optional(),
  contactName: z.string().trim().min(1).max(180).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).transform(tags => Array.from(new Set(tags))).optional(),
});

export type UpdateConversationInput = z.infer<typeof updateConversationSchema>;

export async function updateConversation(id: string, input: UpdateConversationInput, readerId?: string) {
  const parsed = updateConversationSchema.parse(input);
  const { markAsRead, contactName, tags, ...conversationChanges } = parsed;
  const existing = await prisma.conversation.findUniqueOrThrow({ where: { id } });
  if ((existing.channel === "WEB" || existing.channel === "WHATSAPP") && Object.keys(conversationChanges).length) {
    throw new ConversationAssignmentError("Usa Tomar chat o Finalizar atención para cambiar la atención.", 409);
  }
  if (existing.channel === "TELEGRAM") {
    throw new ConversationAssignmentError("Canal desconectado.", 404);
  }

  // Activar Super Bot devuelve la conversación al control automático. Esto evita
  // conservar una asignación anterior que impediría al bot retomarla.
  const data = conversationChanges.botEnabled
    ? { ...conversationChanges, assignedUserId: null, status: "AUTOMATICO" as const }
    : { ...conversationChanges, ...((conversationChanges.assignedUserId || (conversationChanges.status && conversationChanges.status !== "AUTOMATICO")) ? { botEnabled: false } : {}) };

  if (contactName !== undefined || tags !== undefined) {
    let name = contactName;
    if (existing.channel === "WEB" && contactName !== undefined) {
      const clean = webName.safeParse(webDisplayName(contactName));
      if (!clean.success) throw new ConversationAssignmentError("Ingresa el nombre del cliente.", 409);
      name = clean.data + " · WEB-" + id.slice(4, 14).toUpperCase();
    }
    await prisma.chatContact.update({
      where: { id: existing.contactId },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(tags !== undefined ? { tags } : {}),
      },
    });
  }

  // A stale tab or an administrator inspecting the queue cannot consume
  // someone else's unread indicator. A read never changes the pending timer.
  if (markAsRead && readerId) await prisma.conversation.updateMany({
    where: { id, assignedUserId: readerId, botEnabled: false },
    data: { unreadCount: 0, lastReadAt: new Date() },
  });
  if (Object.keys(data).length) await prisma.conversation.update({ where: { id }, data });
  return prisma.conversation.findUniqueOrThrow({
    where: { id },
    include: {
      contact: true,
      assignedUser: { select: { name: true, email: true } },
    },
  });
}

export async function processIncomingMessage(input: IncomingMessageInput) {
  const parsed = incomingMessageSchema.parse(input);
  if (parsed.channel === "WHATSAPP") throw new Error("WhatsApp requiere un evento firmado de YCloud.");
  const timestamp = new Date(parsed.timestamp);
  const isSimulator = parsed.externalContactId.startsWith("SIMULATOR:");
  if (parsed.channel === "WEB" && !isSimulator) throw new Error("Usa la sesión de la tienda para el chat web.");
  const normalizedPhone = normalizeMessagePhone(parsed.phone ?? (isSimulator ? "" : parsed.externalContactId));
  const phone = parsed.phone?.trim() || (isSimulator ? null : normalizedPhone) || null;

  const outcome = await prisma.$transaction(async tx => {
    // Serialize first contact creation and provider retries by canonical sender.
    // All paths take settings before the conversation to avoid control deadlocks.
    await tx.$queryRaw`SELECT id FROM "StoreSettings" WHERE id = 1 FOR SHARE`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${parsed.channel + ":" + (normalizedPhone || parsed.externalContactId)}, 0))`;
    const existingMsg = await tx.chatMessage.findUnique({
      where: { externalMessageId: parsed.externalMessageId },
    });

    if (existingMsg) {
      return {
        ok: true,
        duplicate: true,
        message: null,
        createdConversation: false,
        messageId: existingMsg.id,
        conversationId: existingMsg.conversationId,
      };
    }

    let contact = await tx.chatContact.findUnique({
      where: {
        channel_externalId: {
          channel: parsed.channel,
          externalId: parsed.externalContactId,
        },
      },
    });

    if (!contact && normalizedPhone && !isSimulator) {
      contact = await tx.chatContact.findFirst({
        where: {
          channel: parsed.channel,
          NOT: {
            externalId: { startsWith: "SIMULATOR:" },
          },
          OR: [
            { phoneNormalized: normalizedPhone },
            { phone: { contains: normalizedPhone } },
            { externalId: normalizedPhone },
          ],
        },
      });
    }

    if (contact) {
      const dataToUpdate: Prisma.ChatContactUpdateInput = {};

      if (parsed.name && parsed.name !== contact.name) {
        dataToUpdate.name = parsed.name;
      }

      if (phone && phone !== contact.phone) {
        dataToUpdate.phone = phone;
      }

      if (normalizedPhone && normalizedPhone !== contact.phoneNormalized) {
        dataToUpdate.phoneNormalized = normalizedPhone;
      }

      if (!contact.externalId) {
        dataToUpdate.externalId = parsed.externalContactId;
      }

      if (Object.keys(dataToUpdate).length > 0) {
        contact = await tx.chatContact.update({
          where: { id: contact.id },
          data: dataToUpdate,
        });
      }
    } else {
      contact = await tx.chatContact.create({
        data: {
          channel: parsed.channel,
          externalId: parsed.externalContactId,
          name: parsed.name,
          phone,
          phoneNormalized: normalizedPhone,
        },
      });
    }

    let conversation = await tx.conversation.findFirst({
      where: {
        contactId: contact.id,
        channel: parsed.channel,
        status: { not: "CERRADO" },
      },
      orderBy: { lastMessageAt: "desc" },
    });

    const createdConversation = !conversation;

    if (!conversation) {
      conversation = await tx.conversation.create({
        data: {
          contactId: contact.id,
          channel: parsed.channel,
          status: "AUTOMATICO",
          botEnabled: true,
        },
      });
    }

    const message = await tx.chatMessage.create({
        data: {
          conversationId: conversation.id,
          externalMessageId: parsed.externalMessageId,
          direction: "INBOUND",
          senderType: "CUSTOMER",
          messageType: parsed.type,
          content: parsed.content,
          mediaUrl: parsed.mediaUrl,
          metadata: parsed.metadata ? (parsed.metadata as Prisma.InputJsonValue) : Prisma.JsonNull,
          createdAt: timestamp,
          status: "delivered",
        },
      });
    const updatedConversation = await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          lastMessageAt: timestamp,
          unreadCount: { increment: 1 },
        },
      });
    return {
      ok: true,
      duplicate: false,
      message,
      createdConversation,
      simulation: isSimulator,
      contactId: contact.id,
      conversationId: updatedConversation.id,
      messageId: message.id,
      conversation: {
        status: updatedConversation.status,
        botEnabled: updatedConversation.botEnabled,
        assignedUserId: updatedConversation.assignedUserId,
      },
    };
  }, { timeout: 15_000 });
  const { message, ...result } = outcome;
  if (message) triggerPusherEvent(`chat-${message.conversationId}`, "new-message", message);
  return result;
}
