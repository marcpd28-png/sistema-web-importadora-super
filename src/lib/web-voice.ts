import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { prisma } from "./prisma";
import { lockWebChat, notifyWebChat } from "./web-chat";
import { syncWebTurn, webIdentity } from "./web-inbox";

// Keep recordings private and independent of the current deployment directory.
const voiceDirectory = () => process.env.WEB_VOICE_DIR || path.join(homedir(), ".importadora", "web-voice");
const voiceFile = (id: string) => path.join(voiceDirectory(), id + ".mp3");

export async function voiceResponse(id: string, request: Request) {
  const headers = new Headers({
    "Cache-Control": "private, no-store", "Content-Type": "audio/mpeg",
    "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes",
  });
  if (!/^voice-[a-f0-9]{64}$/.test(id)) return new Response(null, { status: 404 });
  const bytes = await readFile(voiceFile(id)).catch(() => null);
  if (!bytes) return new Response(null, { status: 404 });
  const range = request.headers.get("range")?.match(/^bytes=(\d+)-(\d*)$/);
  const start = Number(range?.[1] || 0);
  const end = Math.min(Number(range?.[2] || bytes.length - 1), bytes.length - 1);
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + bytes.length } });
  if (range) headers.set("Content-Range", "bytes " + start + "-" + end + "/" + bytes.length);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(new Uint8Array(bytes.subarray(start, end + 1)), { status: range ? 206 : 200, headers });
}

export async function saveVoice(sessionId: string, requestId: string, mp3: Buffer) {
  const { conversationId, code } = webIdentity(sessionId, "");
  const id = "voice-" + createHash("sha256").update(conversationId + ":" + requestId).digest("hex");
  await mkdir(voiceDirectory(), { recursive: true, mode: 0o700 });
  const tmp = path.join(voiceDirectory(), randomUUID() + ".tmp");
  try {
    await writeFile(tmp, mp3, { flag: "wx", mode: 0o600 });
    const row = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${conversationId}, 0))`;
      const state = await lockWebChat(tx, conversationId);
      const previous = await tx.shopAssistantLog.findUnique({ where: { id } });
      if (previous) return previous;
      const log = await tx.shopAssistantLog.create({ data: {
        id, sessionId, intent: "web-voice", userMessage: "Nota de voz", createdAt: new Date(),
      } });
      await syncWebTurn(tx, log);
      await tx.conversation.update({
        where: { id: conversationId },
        data: { botEnabled: false, status: state?.assignedUserId ? "ATENDIENDO" : "REQUIERE_ASESOR" },
      });
      // No advisor can see a committed message until its audio is ready.
      await rename(tmp, voiceFile(id));
      return log;
    });
    notifyWebChat(conversationId);
    return { chatCode: code, message: {
      id: id + ":user", role: "user", voiceId: id, createdAt: row.createdAt, text: row.userMessage,
    } };
  } finally {
    await unlink(tmp).catch(() => {});
  }
}
