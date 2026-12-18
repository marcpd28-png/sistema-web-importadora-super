import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { prisma } from "./prisma";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { syncWebTurn, webIdentity } from "./web-inbox";

// Only the customer's request is stored in history. Negotiation data stays in
// the single storefront process and is discarded on hangup, timeout or restart.
type Call = {
  id: string; chat: string; video: boolean; created: number; callerSeen: number;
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
  z.object({ action: z.literal("accept"), id: z.string().uuid(), tab: z.string().uuid() }),
  z.object({ action: z.literal("reject"), id: z.string().uuid() }),
  z.object({ action: z.literal("end"), id: z.string().uuid(), tab: z.string().uuid() }),
  z.object({ action: z.literal("sync"), id: z.string().uuid(), tab: z.string().uuid(),
    sdp: z.string().startsWith("v=0").max(32768).optional(), ready: z.boolean().optional() }),
]);

function sweep() {
  const now = Date.now();
  for (const call of calls.values()) {
    if (now - call.created > (call.agent ? 3600000 : 50000) || now - call.callerSeen > 22000 ||
        (call.agentSeen && now - call.agentSeen > 22000)) calls.delete(call.id);
  }
}

async function start(session: string, video: boolean) {
  await relay();
  const { conversationId: chat, code } = webIdentity(session, "");
  if (calls.size >= 60 || [...calls.values()].some(c => c.chat === chat)) {
    throw new CallError("Hay una llamada en curso. Vuelve a intentarlo en un momento.");
  }
  const id = randomUUID();
  const call: Call = { id, chat, video, created: Date.now(), callerSeen: Date.now() };
  calls.set(id, call);
  const expiry = setInterval(() => {
    sweep();
    if (!calls.has(id)) clearInterval(expiry);
  }, 25000);
  expiry.unref();
  try {
    const log = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${chat}, 0))`;
      const state = await lockWebChat(tx, chat);
      const row = await tx.shopAssistantLog.create({ data: {
        sessionId: session, userMessage: video ? "Solicité una videollamada" : "Solicité una llamada de voz",
        intent: "web-call", createdAt: new Date(),
      } });
      await syncWebTurn(tx, row);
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

export async function signal(input: z.infer<typeof signalSchema>, actor: { session: string } | { agent: string }) {
  sweep();
  const agent = "agent" in actor ? actor.agent : null;
  const forbidden = () => new CallError("Llamada no disponible.", 403);
  if (input.action === "start") {
    if (!("session" in actor)) throw forbidden();
    return start(actor.session, input.video);
  }
  if (input.action === "inbox") {
    if (!agent) throw forbidden();
    return incoming(agent);
  }
  const call = calls.get(input.id);
  if (!call) return { ended: true };
  if ("session" in actor && webIdentity(actor.session, "").conversationId !== call.chat) throw forbidden();
  if (input.action === "accept" || input.action === "reject") {
    if (!agent) throw forbidden();
    if (call.agent) throw new CallError("Otro asesor ya atendió esta llamada.");
    const config = await relay();
    let reserved = false;
    await prisma.$transaction(async tx => {
      const state = await lockWebChat(tx, call.chat);
      if (!state || state.botEnabled || (state.assignedUserId !== agent &&
          (state.assignedUserId || state.status !== "REQUIERE_ASESOR"))) throw forbidden();
      if (call.agent || !calls.has(call.id)) throw new CallError("La llamada ya terminó.");
      if (input.action === "reject") { calls.delete(call.id); return; }
      if ([...calls.values()].some(c => c.agent === agent)) throw new CallError("Ya tienes una llamada en curso.");
      reserved = true;
      call.agent = agent;
      call.agentTab = input.tab;
      call.agentSeen = Date.now();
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
  if (input.action === "end") { calls.delete(call.id); return { ended: true }; }
  if (agent) call.agentSeen = Date.now();
  else call.callerSeen = Date.now();
  if (!call.agent) return { waiting: true };
  const owner = await prisma.conversation.findUnique({
    where: { id: call.chat }, select: { assignedUserId: true, botEnabled: true },
  });
  if (!owner || owner.assignedUserId !== call.agent || owner.botEnabled || !calls.has(call.id)) {
    calls.delete(call.id);
    return { ended: true };
  }
  if (input.sdp) {
    // A voice call never accepts an offer to add a video or data channel.
    if (!input.sdp.includes("m=audio ") || /\bm=application /.test(input.sdp) ||
        call.video !== input.sdp.includes("m=video ")) throw new CallError("Tipo de llamada incorrecto.", 400);
    if (agent) call.answer ??= input.sdp;
    else call.offer ??= input.sdp;
  }
  return {
    ice: !input.ready && !agent ? credentials(await relay(), call, "client") : undefined,
    sdp: agent ? call.offer : call.answer,
  };
}
