import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { mkdtemp, readdir, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { POST } from "../app/api/shop-assistant/photo/route";
import { downloadIncoming } from "./astra-media-files";
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { createShopAssistantLog } from "./shop-assistant-log";
import { webIdentity } from "./web-inbox";
import { readWebAgents } from "./web-chat";
import { batchDigest } from "./astra-conversation";
import { dispatchVerified, deliveryIO } from "./astra-dispatch";
import { defaults } from "./astra-policy";
import { reviewThread } from "./astra-review";
import type { AstraDraft } from "@prisma/client";
import type { Turn } from "./whatsapp-draft";
const url = new URL(process.env.DATABASE_URL || "file:///unset");
const isolated = url.hostname === "127.0.0.1" && url.searchParams.get("schema") === "dispatch_test";
test(
  "Astra distingue la entrega web, Messenger y la aprobación exclusiva de WhatsApp",
  { skip: !isolated },
  async (t) => {
    const receivedAt = new Date(Date.now() - 8_000),
      start = new Date(Date.now() - 18_000);
    await prisma.astraDeliveryChannel.createMany({
      data: ["WEB", "MESSENGER"].map((channel) => ({ channel, enabledFrom: start })),
    });
    t.after(async () => {
      await prisma.$disconnect();
    });
    let sends = 0,
      paused = false,
      newArrival = false,
      timeout = false;
    const turn: Turn = {
      id: "105",
      content: "Catálogo",
      senderType: "CUSTOMER",
      direction: "INBOUND",
      status: "sent",
      createdAt: receivedAt,
      messageType: "TEXT",
    };
    function draft(channel: string, conversationId: string, latest: Turn = turn) {
      return {
        channel,
        conversationId,
        messageId: latest.id,
        receivedAt,
        policyRevision: 1,
        state: "ready",
        text: "NO COPIAR",
        attempts: 1,
        dueAt: receivedAt,
        updatedAt: receivedAt,
        createdAt: receivedAt,
        evidence: {
          history: 0,
          batchDigest: batchDigest([latest]),
          catalogRequested: true,
          products: [],
          writer: "a",
          reason: "b",
        },
      } as AstraDraft;
    }
    const io: typeof deliveryIO = {
      enabled: async () => true,
      policy: async () => ({ config: defaults, revision: 1, date: null }),
      read: async (target) =>
        target.channel === "WEB" ? reviewThread(target, 6) : [newArrival ? { ...turn, id: "106" } : turn],
      conversation: async (id) => {
        const inbox = {
          id: "304",
          inboxId: "402",
          channel: "messenger",
          lastIncomingMessageAt: receivedAt.toISOString(),
          inbox: { name: "qa" },
        };
        return {
          conversation: {
            id,
            botEnabled: !paused,
            contactInboxes: [inbox],
            messages: [
              {
                id: "105",
                messageType: "incoming",
                text: turn.content,
                contactInboxId: inbox.id,
                createdAt: receivedAt.toISOString(),
                deletedAt: null,
                sendError: null,
              },
            ],
          },
          inbox,
        };
      },
      post: async (_, __, text) => {
        sends++;
        assert.match(text, /Enviar pedido/);
        assert.doesNotMatch(text, /NO COPIAR/);
        if (timeout) throw Error("timeout");
        return {
          id: "991",
          messageType: "outgoing",
          text,
          contactInboxId: "304",
          createdAt: new Date().toISOString(),
          deletedAt: null,
          sendError: null,
        };
      },
      author: async () => "Astra",
    };
    await dispatchVerified(draft("WHATSAPP", "123"), io);
    await dispatchVerified({ ...draft("MESSENGER", "213"), receivedAt: new Date(+start - 1) }, io);
    assert.equal(await prisma.astraDispatch.count(), 0);
    await Promise.all([
      dispatchVerified(draft("MESSENGER", "222"), io),
      dispatchVerified(draft("MESSENGER", "222"), io),
    ]);
    assert.equal(sends, 1);
    paused = true;
    await dispatchVerified(draft("MESSENGER", "223"), io);
    paused = false;
    newArrival = true;
    await dispatchVerified(draft("MESSENGER", "224"), io);
    newArrival = false;
    assert.equal(sends, 1);
    timeout = true;
    await assert.rejects(dispatchVerified(draft("MESSENGER", "225"), io), /timeout/);
    await dispatchVerified(draft("MESSENGER", "225"), io);
    assert.equal(sends, 2);
    assert.equal(await prisma.astraDispatch.count({ where: { state: "unknown" } }), 1);
    for (const takeover of [false, true]) {
      const sessionId = randomUUID(),
        id = webIdentity(sessionId, "").conversationId;
      await createShopAssistantLog({ sessionId, userMessage: "Catálogo" });
      const [latest] = (await reviewThread({ channel: "WEB", conversationId: id, messageId: "" }, 6))!;
      await prisma.chatMessage.update({ where: { id: latest.id }, data: { createdAt: receivedAt } });
      if (takeover)
        await prisma.conversation.update({ where: { id }, data: { botEnabled: false, status: "ATENDIENDO" } });
      await dispatchVerified(draft("WEB", id, latest), io);
      await dispatchVerified(draft("WEB", id, latest), io);
      const history = await readWebAgents(sessionId);
      assert.equal(history.length, takeover ? 0 : 1);
      if (!takeover) assert.match(history[0].text, /Generar mi pedido/);
    }
  },
);
test(
  "La foto web es privada, idempotente y solo se consulta desde la conversación original",
  { skip: !isolated },
  async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), "astra-private-"));
    const original = process.env.WEB_VOICE_DIR;
    process.env.WEB_VOICE_DIR = dir;
    t.after(async () => {
      if (original === undefined) delete process.env.WEB_VOICE_DIR;
      else process.env.WEB_VOICE_DIR = original;
      for (const f of await readdir(dir)) await unlink(path.join(dir, f));
      await rmdir(dir);
      await prisma.$disconnect();
    });
    const session = randomUUID(),
      key = randomUUID(),
      conversationId = webIdentity(session, "").conversationId;
    const png = await sharp({ create: { width: 240, height: 220, channels: 3, background: "blue" } })
      .png()
      .toBuffer();
    const send = (origin: string) =>
      POST(
        new Request("https://qa.test/api/shop-assistant/photo", {
          method: "POST",
          headers: {
            host: "qa.test",
            origin,
            "content-type": "image/png",
            "x-web-session": session,
            "x-web-request-id": key,
          },
          body: new Uint8Array(png),
        }),
      );
    assert.equal((await send("https://other.test")).status, 403);
    for (let i = 0; i < 2; i++) assert.equal((await send("https://qa.test")).status, 200);
    const history = (await reviewThread({ channel: "WEB", conversationId, messageId: "" }, 6))!;
    assert.equal(history.length, 1);
    const latest = history[0];
    assert.equal(latest.media?.kind, "image");
    const context = {
      channel: "WEB" as const,
      conversationId,
      messageId: latest.id,
      source: { id: latest.id, media: latest.media! },
      caption: "",
      message: "",
      recentMessages: [],
    };
    assert.equal((await sharp(await downloadIncoming(context)).metadata()).format, "jpeg");
    await assert.rejects(
      downloadIncoming({ ...context, conversationId: webIdentity(randomUUID(), "").conversationId }),
    );
    await assert.rejects(downloadIncoming({ ...context, source: { ...context.source, id: "spoof" } }));
  },
);
