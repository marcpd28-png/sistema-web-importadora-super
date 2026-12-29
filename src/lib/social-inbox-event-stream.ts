import { decodeJwt } from "jose";
import type { NextRequest } from "next/server";
import { canUseMessageCenter, getMessageCenterSession, getMessagingOwnerSession } from "./auth";
import { prisma } from "./prisma";
import { parseSocialChannel } from "./social-inbox";
import { filterInboxInvalidation } from "./inbox-realtime-events";
import { createInboxEventPump } from "./inbox-realtime-client";
import { watchSharedQueue, watchTransfers } from "./advisor-transfer-events";
import { reconcileRealtimeQueue, resolveRealtimeMember, subscribeInboxRealtime } from "./social-inbox-realtime";

export async function socialInboxEventStream(request: NextRequest, rawChannel: string, adminOnly: boolean) {
  const session = await (adminOnly ? getMessagingOwnerSession() : getMessageCenterSession());
  if (!session) return Response.json({ error: "No autorizado." }, { status: 403 });
  const origin = request.headers.get("origin");
  try {
    if ((origin && new URL(origin).host !== request.headers.get("host")) || request.headers.get("sec-fetch-site") === "cross-site") return new Response(null, { status: 403 });
  } catch { return new Response(null, { status: 403 }); }
  const identity = adminOnly && session.role === "ADMIN" && rawChannel === "messenger" && process.env.SOCIAL_INBOX_MESSENGER_ADMIN
    ? { messengerAdminId: session.userId }
    : session.email;
  let channel: ReturnType<typeof parseSocialChannel>, member: Awaited<ReturnType<typeof resolveRealtimeMember>>;
  try { channel = parseSocialChannel(rawChannel); member = await resolveRealtimeMember(identity); }
  catch { return Response.json({ error: "Actualización automática temporalmente no disponible." }, { status: 503 }); }
  const expiresAt = (decodeJwt(request.cookies.get("importadora_session")!.value).exp || 0) * 1000;
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false, heartbeatBusy = false;
      let unsubscribe = () => {};
      const emit = (value: unknown) => {
        if (closed) return;
        // A suspended/slow consumer cannot retain an unbounded private stream.
        if ((controller.desiredSize ?? 0) < -16) { cleanup(); return; }
        try { controller.enqueue(encoder.encode("data: " + JSON.stringify(value) + "\n\n")); } catch { cleanup(); }
      };
      const authorized = async () => {
        if (closed) return false;
        const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { role: true, email: true, requirePasswordChange: true } });
        const valid = Date.now() < expiresAt && user?.email === session.email && user?.role === session.role && canUseMessageCenter(user) && (!adminOnly || user?.role === "ADMIN");
        if (!valid) { emit({ type: "expired" }); cleanup(); }
        return Boolean(valid) && !closed;
      };
      const pump = createInboxEventPump(async event => {
        if (!await authorized()) return;
        if (event.ids.length) await reconcileRealtimeQueue(event.ids, channel);
        if (!await authorized()) return;
        let filtered = event;
        // TikTok currently has a shared inbox policy. Never reveal Messenger
        // conversation identifiers through that channel's stream.
        if (channel === "tiktok") filtered = { ids: [], all: true };
        if (session.role !== "ADMIN" && channel === "messenger") {
          const owned = event.ids.length ? await prisma.$queryRaw<{ conversationId: string }[]>`SELECT "conversationId" FROM "SocialAdvisorQueue" WHERE "channel"='messenger' AND ("advisorId" IS NULL OR "advisorId"=${session.userId}) AND "conversationId"=ANY(${event.ids}::text[])` : [];
          const allowed = filterInboxInvalidation(event, owned.map(row => row.conversationId));
          if (!allowed) return;
          filtered = allowed;
        }
        emit({ type: "invalidate", ...filtered });
      });
      const stopQueue = watchSharedQueue(channel, () => emit({ type: "invalidate", all: true, ids: [] }));
      const unwatch = !adminOnly && channel === "messenger" && session.role === "ASESOR"
        ? watchTransfers(session.userId, removed => emit({ type: "assignment", removed }))
        : () => {};
      cleanup = () => {
        if (closed) return;
        stopQueue(); unwatch();
        closed = true; clearInterval(heartbeat); clearTimeout(lifetime); pump.stop(); unsubscribe(); request.signal.removeEventListener("abort", cleanup);
        try { controller.close(); } catch { /* Already cancelled. */ }
      };
      const heartbeat = setInterval(() => {
        if (heartbeatBusy) return;
        heartbeatBusy = true;
        void authorized().then(valid => { if (valid) emit({ type: "heartbeat" }); }).catch(cleanup).finally(() => { heartbeatBusy = false; });
      }, 15000);
      // Re-open with a fresh cookie and native membership check periodically.
      const lifetime = setTimeout(cleanup, Math.max(1, Math.min(120000, expiresAt - Date.now())));
      request.signal.addEventListener("abort", cleanup, { once: true });
      if (request.signal.aborted) { cleanup(); return; }
      try { unsubscribe = subscribeInboxRealtime(identity, member, { event: event => pump.push(event), status: ready => emit({ type: "status", ready }) }); }
      catch { cleanup(); return; }
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
}
