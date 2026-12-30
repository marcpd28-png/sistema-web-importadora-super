import { NextRequest, NextResponse } from "next/server";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { getMessageCenterSession } from "@/lib/auth";
import { isAdvisorConversationAccessible } from "@/lib/messages-service";
import { prisma } from "@/lib/prisma";
import { inboxPreviewResponse } from "@/lib/inbox-preview-response";
import { ycloudMediaKind } from "@/lib/ycloud-media";
import { savedProductPhotos,salesPhotoFile } from "@/lib/astra-sales-photos";
import { voiceResponse, webPhoto } from "@/lib/web-voice";
import { playVoice } from "@/lib/advisor-voice";
import { paymentVersion, readPaymentCard, sheetPrefix, sheetVersion } from "@/lib/astra-payment-sheet";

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
        senderType: true,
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
    const meta = message.metadata as Record<string, unknown> | null;
    const paymentSheet = message.conversation.channel === "WEB" && id.startsWith(sheetPrefix) ? paymentVersion(meta) :
      message.conversation.channel === "WHATSAPP" && id.startsWith("waout:") && meta?.astra === true && meta.paymentSheet === true ? sheetVersion : null;
    if (paymentSheet && message.senderType === "BOT" && message.direction === "OUTBOUND" && message.messageType === "IMAGE") {
      const bytes = (await readPaymentCard(prisma, paymentSheet, true))?.jpeg;
      if (!bytes || !await canStillRead()) return new Response(null, { status: 404 });
      return new Response(new Uint8Array(bytes), { headers: {
        "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      } });
    }
    if (message.conversation.channel === "WHATSAPP" && message.direction === "OUTBOUND" && message.senderType === "BOT" && message.messageType === "IMAGE") {
      const meta = message.metadata as Record<string,unknown> | null;
      const photos = meta?.astra === true && meta.paymentSheet === false ? savedProductPhotos(meta.productPhotos) : [];
      if (photos.length && photos[0].url === message.mediaUrl) {
        const file = await salesPhotoFile(photos).catch(() => null);
        if (!file || !(await canStillRead())) return new Response(null,{status:404});
        return new Response(file,{headers:{"Content-Type":"image/jpeg","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
      }
    }
    const image = id.match(/^shop:(photo-[a-f0-9]{64}):0$/);
    if (image && message.conversation.channel === "WEB" && message.direction === "INBOUND" && message.messageType === "IMAGE") {
      const bytes = await webPhoto(image[1]).catch(()=>null);
      if (!bytes || !(await canStillRead())) return new Response(null,{status:404});
      return new Response(new Uint8Array(bytes),{headers:{"Content-Type":"image/jpeg","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
    }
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
    const playable = message.messageType==="AUDIO" && request.nextUrl.searchParams.get("play")==="mp3";
    const range = playable ? null : request.headers.get("range");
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
    if (playable) return await playVoice(response,request,canStillRead,request.method==="HEAD");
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
