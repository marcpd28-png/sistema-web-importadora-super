import { registerTestContact } from "./web-contact.fixture";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import assert from "node:assert/strict";
import test from "node:test";
import { prisma } from "./prisma";
import { webIdentity } from "./web-inbox";
import { GET, POST } from "../app/api/shop-assistant/voice/route";

const db = new URL(process.env.DATABASE_URL || "http://invalid");
const local = process.env.WEB_CHAT_TEST === "1" && ["localhost", "127.0.0.1"].includes(db.hostname);

test("la nota privada llega una vez, pausa el bot y solo se reproduce con la sesión correcta", { skip: !local }, async t => {
  const session = randomUUID();
  const key = randomUUID();
  const { conversationId, externalId } = webIdentity(session, "");
  const dir = await mkdtemp(path.join(tmpdir(), "voice-test-"));
  const oldDir = process.env.WEB_VOICE_DIR;
  process.env.WEB_VOICE_DIR = dir;
  t.after(async () => {
    if (oldDir) process.env.WEB_VOICE_DIR = oldDir;
    else delete process.env.WEB_VOICE_DIR;
    const rows = await prisma.shopAssistantLog.findMany({ where: { sessionId: session, intent: "web-voice" } });
    for (const { id } of rows) await unlink(path.join(dir, id + ".mp3"));
    await rmdir(dir);
    await prisma.chatContact.deleteMany({ where: { externalId, channel: "WEB" } });
    await prisma.shopAssistantLog.deleteMany({ where: { sessionId: session } });
    await prisma.$disconnect();
  });
  const executable = typeof ffmpegPath === "string" && existsSync(ffmpegPath) ? ffmpegPath : "ffmpeg";
  const { stdout } = await promisify(execFile)(executable, ["-nostdin", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=0.3", "-c:a", "libopus", "-f", "webm", "pipe:1"],
  { encoding: "buffer", windowsHide: true });
  const send = (body = stdout, mime = "audio/webm") => POST(new Request("https://store.test/voice", {
    method: "POST", body: new Uint8Array(body), headers: { origin: "https://store.test", host: "store.test",
      "x-web-session": session, "x-web-request-id": key, "content-type": mime },
  }));
  assert.equal((await send(stdout, "text/plain")).status, 415);
  assert.equal((await send(Buffer.from("invalid"))).status, 400);
  assert.equal((await send()).status, 409);
  await registerTestContact(session);
  const result = await send();
  assert.equal(result.status, 200);
  const saved = await result.json();
  assert.deepEqual(await (await send()).json(), saved);
  const chat = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId }, include: { messages: true } });
  assert.equal(chat.messages.length, 1);
  assert.equal(chat.messages[0].messageType, "AUDIO");
  assert.equal(chat.messages[0].senderType, "CUSTOMER");
  assert.equal(chat.botEnabled, false);
  assert.equal(chat.status, "REQUIERE_ASESOR");
  assert.ok(!JSON.stringify([chat, saved]).includes(session));
  const play = (id: string) => GET(new Request("https://store.test/voice?id=" + saved.message.voiceId,
    { headers: { "x-web-session": id, range: "bytes=0-61" } }));
  assert.equal((await play(randomUUID())).status, 404);
  const response = await play(session);
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-type"), "audio/mpeg");
  assert.equal((await response.arrayBuffer()).byteLength, 62);
});
