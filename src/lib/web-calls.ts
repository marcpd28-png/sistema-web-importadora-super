import { assignOpenWork } from "./shared-attention";
import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { prisma } from "./prisma";
import { lockWebChat, notifyWebChat, sendWebMessage } from "./web-chat";
import { syncWebTurn, webIdentity } from "./web-inbox";

// The attempt is persisted for follow-up. Negotiation data stays in memory.
const ringingMs = 50_000;
type Call = {
  id: string; chat: string; video: boolean; created: number; clientSeen?: number;
  outbound?: { name: string; clientTab?: string; declined?: boolean };
  agent?: string; agentTab?: string; agentSeen?: number; offer?: string; answer?: string;
};
const runtime = globalThis as typeof globalThis & { webCalls?: Map<string, Call> };
const calls = runtime.webCalls ??= new Map<string, Call>();
const turnConfig = z.union([
  z.object({ url: z.string().regex(/^turns?:/), secret: z.string().min(32) }),
  z.object({ urls: z.string().regex(/^turns?:/), username: z.string(), credential: z.string() }),
]);
type Relay = z.infer<typeof turnConfig>;
async function relay(): Promise<Relay | null> {
  try {
    const file = process.env.WEB_TURN_FILE || path.join(homedir(), ".importadora", "web-turn.json");
    return turnConfig.parse(JSON.parse(await readFile(file, "utf8")));
  } catch {
    if (process.env.NODE_ENV === "production") throw new CallError("Las llamadas no están disponibles. Escribe al asesor.", 503);
    return null;
  }
}

function credentials(config: Relay | null, call: Call, side: string) {
  if (!config || !("secret" in config)) return config;
  const username = Math.ceil((call.created + 3900000) / 1000) + ":" + call.id + ":" + side;
  const credential = createHmac("sha1", config.secret).update(username).digest("base64");
  return { urls: config.url, username, credential };
}

export class CallError extends Error {
  constructor(message: string, public status = 409) { super(message); }
}

export const signalSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), video: z.boolean() }),
  z.object({ action: z.literal("inbox") }),
  z.object({ action: z.literal("dial"), chat: z.string().regex(/^web_[a-f0-9]{64}$/),
    video: z.boolean(), tab: z.string().uuid() }),
  z.object({ action: z.literal("accept"), id: z.string().uuid(), tab: z.string().uuid() }),
  z.object({ action: z.literal("reject"), id: z.string().uuid() }),
  z.object({ action: z.literal("end"), id: z.string().uuid(), tab: z.string().uuid() }),
  z.object({ action: z.literal("sync"), id: z.string().uuid(), tab: z.string().uuid(),
    sdp: z.string().startsWith("v=0").max(32768).optional(), ready: z.boolean().optional() }),
]);

function waiting(call: Call) {
  return call.outbound ? !call.outbound.clientTab : !call.agent;
}

function finish(call: Call) {
  if (calls.delete(call.id) && call.outbound) notifyWebChat(call.chat);
}

function sweep() {
  const now = Date.now();
  for (const call of calls.values()) {
    if (now - call.created > (waiting(call) ? ringingMs : 3600000) ||
        (call.clientSeen && now - call.clientSeen > 22000) ||
        (call.agentSeen && now - call.agentSeen > 22000)) finish(call);
  }
}

export function ringingCall(id: string) {
  sweep();
  const call = calls.get(id);
  if (!call?.agent || !call.outbound || call.outbound.declined || !waiting(call)) return;
  return { chat: call.chat, agent: call.agent, video: call.video, until: call.created + ringingMs };
}

function reserve(chat: string, video: boolean, origin: Pick<Call, "agent" | "agentTab" | "outbound"> = {}) {
  if (calls.size >= 60 || [...calls.values()].some(c => c.chat === chat || (origin.agent && origin.agent === c.agent))) {
    throw new CallError("Hay una llamada en curso. Vuelve a intentarlo en un momento.");
  }
  const id = randomUUID();
  const created = Date.now();
  const call: Call = { id, chat, video, created, ...origin, ...(origin.agent ? { agentSeen: created } : { clientSeen: created }) };
  calls.set(id, call);
  const expiry = setInterval(() => {
    sweep();
    if (!calls.has(id)) clearInterval(expiry);
  }, 25000);
  expiry.unref();
  return call;
}

// Only the authenticated chat owner may place the call. The same transaction
// as a text reply verifies the assignment, session and paused bot before ringing.
async function dial(chat: string, video: boolean, tab: string, agent: string, name?: string) {
  await relay();
  const first = name?.trim().split(/\s+/)[0];
  const advisor = first && /^[\p{L}\p{M}’'-]{1,40}$/u.test(first) ? first : "Asesor";
  const call = reserve(chat, video, { agent, agentTab: tab, outbound: { name: advisor } });
  try {
    await sendWebMessage(chat, {
      type: "TEXT", requestId: call.id, content: (video ? "Videollamada" : "Llamada de voz") + " de " + advisor + " · Asesor de la tienda",
    }, agent);
    return { id: call.id };
  } catch (error) {
    finish(call);
    throw error;
  }
}

// Called by the live history route. Never return SDP, credentials, the agent's
// internal id or any other customer's invite in a history snapshot.
export function customerInvite(session: string, owner?: string | null) {
  sweep();
  if (!owner) return;
  const chat = webIdentity(session, "").conversationId;
  const call = [...calls.values()].find(c => c.chat === chat && c.agent === owner);
  if (!call?.outbound || call.outbound.declined || !waiting(call)) return;
  return { id: call.id, video: call.video, name: call.outbound.name };
}

async function start(session: string, video: boolean) {
  await relay();
  const { conversationId: chat, code } = webIdentity(session, "");
  const { id, created } = reserve(chat, video);
  try {
    const log = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${chat}, 0))`;
      const state = await lockWebChat(tx, chat);
      const row = await tx.shopAssistantLog.create({ data: {
        sessionId: session, userMessage: video ? "Solicité una videollamada" : "Solicité una llamada de voz",
        intent: "web-call", createdAt: new Date(),
      } });
      await syncWebTurn(tx, row);
      await tx.webCallAttempt.create({ data: {
        id, conversationId: chat, video, startedAt: new Date(created), missedAfter: new Date(created + ringingMs),
      } });
      await tx.conversation.update({ where: { id: chat },
        data: { botEnabled: false, status: state?.assignedUserId ? "ATENDIENDO" : "REQUIERE_ASESOR" } });
      return row;
    });
    notifyWebChat(chat);
    return { id, chatCode: code, message: {
      id: log.id + ":user", role: "user", text: log.userMessage, createdAt: log.createdAt, meta: { intent: "web-call" },
    } };
  } catch (error) {
    calls.delete(id);
    throw error;
  }
}

async function incoming(agent: string) {
  const pending = [...calls.values()].filter(c => !c.agent);
  if (!pending.length) return { incoming: [] };
  const chats = await prisma.conversation.findMany({
    where: { id: { in: pending.map(c => c.chat) }, channel: "WEB", botEnabled: false,
      OR: [{ assignedUserId: agent }, { assignedUserId: null, status: "REQUIERE_ASESOR" }] },
    select: { id: true, contact: { select: { name: true } } },
  });
  return { incoming: pending.flatMap(c => {
    const chat = chats.find(row => row.id === c.chat);
    return chat && !c.agent ? [{ id: c.id, video: c.video, name: chat.contact.name }] : [];
  }) };
}

export async function signal(input: z.infer<typeof signalSchema>, actor: { session: string } | { agent: string; name?: string }) {
  sweep();
  const agent = "agent" in actor ? actor.agent : null;
  const forbidden = () => new CallError("Llamada no disponible.", 403);
  if (input.action === "start") {
    if (!("session" in actor)) throw forbidden();
    return start(actor.session, input.video);
  }
  if (input.action === "dial") {
    if (!("agent" in actor)) throw forbidden();
    return dial(input.chat, input.video, input.tab, actor.agent, actor.name);
  }
  if (input.action === "inbox") {
    if (!agent) throw forbidden();
    return incoming(agent);
  }
  const call = calls.get(input.id);
  if (!call) return { ended: true };
  if ("session" in actor && webIdentity(actor.session, "").conversationId !== call.chat) throw forbidden();
  if (input.action === "accept" || input.action === "reject") {
    if (call.outbound) {
      if (agent) throw forbidden();
      const state = await prisma.conversation.findUnique({
        where: { id: call.chat }, select: { assignedUserId: true, botEnabled: true },
      });
      if (!state || state.botEnabled || state.assignedUserId !== call.agent || !calls.has(call.id)) {
        finish(call);
        return { ended: true };
      }
      // Multiple open tabs share the session. Only the first to accept can
      // exchange media or hang up, even if another tab has a stale banner.
      if (!waiting(call) || call.outbound.declined) throw new CallError("La llamada ya se atendió o terminó.");
      if (input.action === "reject") call.outbound.declined = true;
      else {
        call.outbound.clientTab = input.tab;
        call.clientSeen = Date.now();
      }
      notifyWebChat(call.chat);
      return input.action === "reject" ? { ended: true } : { accepted: true };
    }
    if (!agent) throw forbidden();
    if (call.agent) throw new CallError("Otro asesor ya atendió esta llamada.");
    const config = await relay();
    let reserved = false;
    await prisma.$transaction(async tx => {
      const state = await lockWebChat(tx, call.chat);
      if (!state || state.botEnabled || (state.assignedUserId !== agent &&
          (state.assignedUserId || state.status !== "REQUIERE_ASESOR"))) throw forbidden();
      if (call.agent || !calls.has(call.id)) throw new CallError("La llamada ya terminó.");
      if (input.action === "reject") {
        await tx.webCallAttempt.updateMany({ where: { id: call.id, answeredAt: null }, data: { endedAt: new Date() } });
        calls.delete(call.id);
        return;
      }
      if ([...calls.values()].some(c => c.agent === agent)) throw new CallError("Ya tienes una llamada en curso.");
      reserved = true;
      call.agent = agent;
      call.agentTab = input.tab;
      call.agentSeen = Date.now();
      await assignOpenWork(tx, "WEB", [call.chat], agent);
      await tx.webCallAttempt.updateMany({ where: { id: call.id }, data: { answeredAt: new Date() } });
      await tx.conversation.update({ where: { id: call.chat }, data: {
        assignedUserId: agent, botEnabled: false, status: "ATENDIENDO",
      } });
    }).catch(error => {
      if (reserved) calls.delete(call.id);
      throw error;
    });
    if (input.action === "reject") return { ended: true };
    notifyWebChat(call.chat);
    return { chat: call.chat, ice: credentials(config, call, "agent") };
  }
  if (agent && (agent !== call.agent || input.tab !== call.agentTab)) throw forbidden();
  if (!agent && call.outbound && input.tab !== call.outbound.clientTab) throw forbidden();
  if (input.action === "end" || call.outbound?.declined) {
    if (!call.outbound && waiting(call)) {
      await prisma.webCallAttempt.updateMany({ where: { id: call.id, answeredAt: null }, data: { endedAt: new Date() } });
    }
    finish(call);
    return { ended: true, ...(call.outbound?.declined ? { declined: true } : {}) };
  }
  if (agent) call.agentSeen = Date.now();
  else call.clientSeen = Date.now();
  if (!call.agent) return { waiting: true };
  const owner = await prisma.conversation.findUnique({
    where: { id: call.chat }, select: { assignedUserId: true, botEnabled: true },
  });
  if (!owner || owner.assignedUserId !== call.agent || owner.botEnabled || !calls.has(call.id)) {
    finish(call);
    return { ended: true };
  }
  if (waiting(call)) return { waiting: true };
  if (input.sdp) {
    // A voice call never accepts an offer to add a video or data channel.
    if (!input.sdp.includes("m=audio ") || /\bm=application /.test(input.sdp) ||
        call.video !== input.sdp.includes("m=video ")) throw new CallError("Tipo de llamada incorrecto.", 400);
    if (agent) call.answer ??= input.sdp;
    else call.offer ??= input.sdp;
  }
  return {
    ice: !input.ready ? credentials(await relay(), call, agent ? "agent" : "client") : undefined,
    sdp: agent ? call.offer : call.answer,
  };
}
