import { SignJWT } from "jose";
import WebSocket from "ws";
import { socialRequest, type SocialChannel, type SocialConversation } from "./social-inbox";
import { syncQueueConversations, type QueueSource } from "./social-advisor-queue";
import { createInboxSingleFlight } from "./inbox-single-flight";
import { saveSocialAuthor } from "./social-message-authors";
import { parseInboxInvalidation, type InboxInvalidation } from "./inbox-realtime-events";

type Member = { id: string; userId: string; workspaceId: string; role: string; permissions?: { contacts?: boolean; superAdmin?: boolean } };
type Listener = { event: (value: InboxInvalidation) => void; status: (ready: boolean) => void };
type Hub = { listeners: Set<Listener>; ready: boolean; stop: () => void };
type State = { hubs: Map<string, Hub>; reads: ReturnType<typeof createInboxSingleFlight> };
const shared = globalThis as typeof globalThis & { superInboxRealtime?: State };
const state = shared.superInboxRealtime ??= { hubs: new Map(), reads: createInboxSingleFlight() };

type RealtimeIdentity = string | { messengerAdminId: string };
type RealtimeLink = { memberId: string; userId: string };

function realtimeLink(identity: RealtimeIdentity): RealtimeLink | undefined {
  if (typeof identity !== "string") {
    // The web admin and the workspace owner have separate logins. Use the
    // server's chat subscription only for the explicitly configured web ID.
    const link = JSON.parse(process.env.SOCIAL_INBOX_MESSENGER_ADMIN || "null") as (RealtimeLink & { webUserId: string }) | null;
    return link && identity.messengerAdminId && link.webUserId === identity.messengerAdminId ? link : undefined;
  }
  const email = identity.toLowerCase();
  const mapping = JSON.parse(process.env.SOCIAL_INBOX_REALTIME_MEMBERS || "{}") as Record<string, { memberId: string; userId: string }>;
  return Object.hasOwn(mapping, email) ? mapping[email] : undefined;
}

export async function resolveRealtimeMember(identity: RealtimeIdentity): Promise<Member> {
  const mapped = realtimeLink(identity);
  if (!mapped || !/^\d+$/.test(mapped.memberId) || !/^\d+$/.test(mapped.userId) || !process.env.SOCIAL_INBOX_REALTIME_SECRET || !process.env.SOCIAL_INBOX_WORKSPACE_ID || typeof WebSocket === "undefined") throw new Error("Realtime unavailable");
  // Check live membership on every new stream and upstream reconnect.
  const member = await socialRequest<Member>(`/members/${mapped.memberId}`);
  const allowed = typeof identity === "string" ? ["owner", "agent"].includes(member.role) : member.role === "owner";
  if (!allowed || member.id !== mapped.memberId || member.userId !== mapped.userId || member.workspaceId !== process.env.SOCIAL_INBOX_WORKSPACE_ID) {
    throw new Error("Realtime unavailable");
  }
  return member;
}

/** Reuse the existing serialized index refresh; its regular worker remains a fallback. */
export async function reconcileRealtimeQueue(ids: readonly string[], channel: SocialChannel) {
  // Coalesce copies received by different advisers. Bound bulk events to avoid
  // turning a single notification into an unbounded provider scan.
  for (let offset = 0; offset < Math.min(ids.length, 24); offset += 3) {
    await Promise.all(ids.slice(offset, offset + 3).map(id => state.reads.run(channel + ":" + id, async () => {
      const { data } = await socialRequest<{ data: SocialConversation & { createdAt?: string; lastActivityAt?: string | null } }>(`/conversations/${id}`);
      if (data.id === id && typeof data.createdAt === "string" && data.contactInboxes.some(inbox => inbox.channel === channel)) {
        await syncQueueConversations([{ ...data, createdAt: data.createdAt, lastActivityAt: data.lastActivityAt ?? null } as QueueSource], channel);
      }
    }).catch(() => undefined)));
  }
}

/** One upstream connection per actual connected member, shared between their tabs. */
export function subscribeInboxRealtime(identity: RealtimeIdentity, member: Member, listener: Listener) {
  const key = member.workspaceId + ":" + member.userId;
  let hub = state.hubs.get(key);
  if (!hub) {
    const listeners = new Set<Listener>();
    let socket: WebSocket | undefined, stopped = false, attempts = 0;
    let retry: ReturnType<typeof setTimeout> | undefined, heartbeat: ReturnType<typeof setInterval> | undefined;
    const created: Hub = { listeners, ready: false, stop: () => {} };
    const status = (ready: boolean) => { created.ready = ready; for (const target of listeners) target.status(ready); };
    const connect = async () => {
      if (stopped) return;
      try {
        const current = await resolveRealtimeMember(identity);
        if (stopped || current.userId !== member.userId || current.workspaceId !== member.workspaceId) return;
        const token = await new SignJWT({ purpose: "member-connect", userId: member.userId }).setProtectedHeader({ alg: "HS256" }).setAudience("workspace:" + member.workspaceId).setIssuedAt().setExpirationTime("60s").sign(new TextEncoder().encode(process.env.SOCIAL_INBOX_REALTIME_SECRET!));
        if (stopped) return;
        const url = new URL(`/parties/workspaces/${member.workspaceId}`, process.env.SOCIAL_INBOX_REALTIME_URL || "ws://127.0.0.1:11999");
        if (!["ws:", "wss:"].includes(url.protocol)) throw new Error("Invalid realtime transport");
        url.searchParams.set("token", token); url.searchParams.set("protocol", "v2");
        const currentSocket = new WebSocket(url, { handshakeTimeout: 12000, perMessageDeflate: false, maxPayload: 1024 * 1024 }); socket = currentSocket;
        let alive = true;
        currentSocket.on("pong", () => { alive = true; });
        currentSocket.onopen = () => {
          if (stopped || socket !== currentSocket) { currentSocket.terminate(); return; }
          attempts = 0; currentSocket.send(JSON.stringify({ type: "subscribe", topics: ["chat"] })); status(true);
          heartbeat = setInterval(() => {
            if (!alive) { currentSocket.terminate(); return; }
            alive = false; if (currentSocket.readyState === WebSocket.OPEN) currentSocket.ping();
          }, 15000);
        };
        currentSocket.onmessage = async event => {
          if (stopped || socket !== currentSocket || typeof event.data !== "string") return;
          const writes: Promise<string>[] = [];
          const value = parseInboxInvalidation(event.data, (conversationId, messageId) => {
            writes.push(saveSocialAuthor("messenger", conversationId, messageId, "Super Bot"));
          });
          if (writes.length) await Promise.all(writes);
          if (stopped || socket !== currentSocket) return;
          if (value) for (const target of listeners) target.event(value);
        };
        currentSocket.onerror = () => { if (socket === currentSocket) status(false); };
        currentSocket.onclose = () => {
          clearInterval(heartbeat);
          if (socket !== currentSocket) return;
          socket = undefined; status(false);
          if (!stopped) retry = setTimeout(() => void connect(), Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5)) + Math.random() * 500);
        };
      } catch {
        status(false);
        if (!stopped) retry = setTimeout(() => void connect(), Math.min(30000, 2000 * 2 ** Math.min(attempts++, 4)));
      }
    };
    created.stop = () => { stopped = true; clearTimeout(retry); clearInterval(heartbeat); socket?.terminate(); socket = undefined; };
    hub = created; state.hubs.set(key, created);
    void connect();
  }
  if (hub.listeners.size >= 6) throw new Error("Too many streams");
  hub.listeners.add(listener); listener.status(hub.ready);
  return () => {
    hub!.listeners.delete(listener);
    if (!hub!.listeners.size) { hub!.stop(); if (state.hubs.get(key) === hub) state.hubs.delete(key); }
  };
}
