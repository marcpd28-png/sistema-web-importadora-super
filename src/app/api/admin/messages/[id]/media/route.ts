import { NextRequest, NextResponse } from "next/server";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { getMessageCenterSession } from "@/lib/auth";
import { isAdvisorConversationAccessible } from "@/lib/messages-service";
import { prisma } from "@/lib/prisma";
import { telegramBridgeHeaders, telegramBridgeUrl } from "@/lib/telegram-bridge";
import { inboxPreviewResponse } from "@/lib/inbox-preview-response";
import { ycloudMediaKind } from "@/lib/ycloud-media";
import { voiceResponse } from "@/lib/web-voice";

export const runtime = "nodejs";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getMessageCenterSession();
  if (!session) {
    return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  }

  try {
    const { id } = await params;
    const message = await prisma.chatMessage.findUnique({
      where: { id },
      select: {
        mediaUrl: true,
        direction: true,
        messageType: true,
        metadata: true,
        conversation: { select: { id: true, channel: true } },
      },
    });
    if (!message || (session.role === "ASESOR" && !(await isAdvisorConversationAccessible(message.conversation.id, session.userId)))) {
      return NextResponse.json({ error: "Archivo no disponible" }, { status: 404 });
    }
    const preview = request.nextUrl.searchParams.get("preview") === "1";
    if (preview && message.messageType !== "IMAGE") {
      return NextResponse.json({ error: "Vista previa no disponible" }, { status: 404 });
    }
    const canStillRead = async () => session.role !== "ASESOR" || isAdvisorConversationAccessible(message.conversation.id, session.userId);
    const voice = id.match(/^shop:(voice-[a-f0-9]{64}):0$/);
    if (voice && message.conversation.channel === "WEB" && message.direction === "INBOUND" && message.messageType === "AUDIO") {
      return voiceResponse(voice[1], request);
    }
    const upload = message.mediaUrl?.match(/^\/uploads\/documents\/([\w-]+\.(?:jpe?g|png|webp|gif))$/i);
    if (preview && upload && message.direction === "OUTBOUND" && message.conversation.channel === "WHATSAPP") {
      return await inboxPreviewResponse(request, ["sent", id, upload[1]], async () => {
        const file = path.join(/* turbopackIgnore: true */ process.cwd(), "public", "uploads", "documents", upload[1]);
        const info = await stat(file);
        if (!info.isFile() || info.size > 10 * 1024 * 1024) throw new Error("Invalid image");
        return new Response(new Uint8Array(await readFile(file)));
      }, canStillRead);
    }
    if (message.conversation.channel === "TELEGRAM") {
      const fileId = (message.metadata as Record<string, unknown> | null)?.telegramFileId;
      if (typeof fileId !== "string") return NextResponse.json({ error: "Archivo no disponible" }, { status: 404 });
      const headers = new Headers(telegramBridgeHeaders());
      if (preview) {
        return await inboxPreviewResponse(request, ["telegram", id, fileId], () =>
          fetch(telegramBridgeUrl(`media?fileId=${encodeURIComponent(fileId)}`), {
            headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000),
          }), canStillRead);
      }
      const range = request.headers.get("range");
      if (range && /^bytes=\d*-\d*$/.test(range)) headers.set("Range", range);
      // Limit the wait for headers, not the duration of a large catalog download.
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 60000);
      let response: Response;
      try {
        response = await fetch(telegramBridgeUrl(`media?fileId=${encodeURIComponent(fileId)}`), { headers, redirect: "error", cache: "no-store", signal: controller.signal });
      } finally { clearTimeout(timeout); }
      if (!response.ok) return NextResponse.json({ error: "Telegram no pudo entregar el archivo" }, { status: 502 });
      const output = new Headers({ "Content-Type": response.headers.get("content-type") || "application/octet-stream", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": message.messageType === "DOCUMENT" ? "attachment" : "inline" });
      for (const key of ["content-length", "content-range", "accept-ranges"]) { const value = response.headers.get(key); if (value) output.set(key, value); }
      return new NextResponse(response.body, { headers: output, status: response.status });
    }

    const mediaKind = ycloudMediaKind(message?.mediaUrl ?? null);
    if (!message || message.conversation.channel !== "WHATSAPP" || !mediaKind) {
      return NextResponse.json({ error: "Archivo no disponible" }, { status: 404 });
    }
    const apiKey = process.env.YCLOUD_API_KEY?.trim();
    if (mediaKind === "api" && !apiKey) {
      return NextResponse.json({ error: "YCloud no está configurado" }, { status: 503 });
    }
    const headers = new Headers({ "Accept-Encoding": "identity" });
    // CDN links contain their own, scoped signature. Never disclose the API key to them.
    if (mediaKind === "api" && apiKey) headers.set("X-API-Key", apiKey);
    if (preview) {
      return await inboxPreviewResponse(request, ["whatsapp", id, message.mediaUrl], () =>
        fetch(message.mediaUrl!, { headers, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000) }),
        canStillRead);
    }
    const range = request.headers.get("range");
    if (range && /^bytes=\d*-\d*$/.test(range)) headers.set("Range", range);
    const response = await fetch(message.mediaUrl!, {
      headers,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status !== 200 && response.status !== 206) {
      await response.body?.cancel();
      return NextResponse.json({ error: "YCloud no pudo entregar el archivo" }, { status: 502 });
    }
    const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() || "";
    const allowed = /^(image\/(png|jpeg|gif|webp)|video\/(mp4|3gpp|webm)|audio\/(mpeg|mp4|ogg|aac|amr|webm|wav)|application\/pdf)$/;
    const output = new Headers({
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Type": allowed.test(mime) ? mime : "application/octet-stream",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": message.messageType === "DOCUMENT" ? "attachment" : "inline",
    });
    for (const name of ["content-length", "content-range", "accept-ranges"]) {
      const value = response.headers.get(name);
      if (value) output.set(name, value);
    }
    return new NextResponse(response.body, { status: response.status, headers: output });
  } catch (error) {
    console.error("Error serving chat media:", error instanceof Error ? error.name : "Unknown error");
    return NextResponse.json({ error: "No se pudo cargar el archivo" }, { status: 502 });
  }
}
