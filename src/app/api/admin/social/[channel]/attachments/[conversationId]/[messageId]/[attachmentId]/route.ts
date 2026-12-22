import { socialAttachmentScope } from "@/lib/social-attachment-index";
import { findSocialAttachment } from "@/lib/social-inbox-history";
import { inboxPreviewResponse } from "@/lib/inbox-preview-response";
import { requireSocialQueueAccess } from "@/lib/social-advisor-queue";
import { fetchAttachment } from "@/lib/social-attachment-download";
import { playVoice } from "@/lib/advisor-voice";
import { NextRequest, NextResponse } from "next/server";
import { getMessageCenterSession } from "@/lib/auth";
import {
  parseSocialChannel,
  socialAttachmentKind,
  SocialInboxError,
  type SocialAttachment,
} from "@/lib/social-inbox";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ channel: string; conversationId: string; messageId: string; attachmentId: string }> };

function failure(error: unknown) {
  return NextResponse.json(
    { error: error instanceof SocialInboxError ? error.message : "No se pudo cargar el adjunto." },
    { status: error instanceof SocialInboxError ? error.status : 502, headers: { "Cache-Control": "private, no-store" } },
  );
}

function validOpaqueId(value: string) {
  return value.length > 0 && value.length <= 200 && !/[\x00-\x1f\x7f\\/]/.test(value) && value !== "." && value !== "..";
}

function requestedRange(request: NextRequest) {
  const range = request.headers.get("range");
  return range && /^bytes=\d*-\d*$/.test(range) ? range : null;
}

function safeMediaType(value: string | null | undefined) {
  const type = value?.split(";", 1)[0]?.trim().toLowerCase();
  if (!type) return null;
  return new Set([
    "image/jpeg", "image/png", "image/gif", "image/webp", "image/avif",
    "audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm",
    "video/mp4", "video/webm", "video/quicktime", "application/pdf", "text/plain", "text/csv",
    "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ]).has(type) ? type : null;
}

function outputHeaders(response: Response, file: SocialAttachment) {
  const contentType = safeMediaType(file.mimeType) || safeMediaType(response.headers.get("content-type")) || "application/octet-stream";
  const inline = contentType.startsWith("image/") || contentType.startsWith("audio/") || contentType.startsWith("video/");
  const headers = new Headers({
    "Content-Type": contentType,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": inline ? "inline" : "attachment",
  });
  for (const key of ["content-length", "content-range", "accept-ranges"]) {
    const value = response.headers.get(key);
    if (value) headers.set(key, value);
  }
  return headers;
}

async function serve(request: NextRequest, context: Context, headOnly: boolean) {
  const session = await getMessageCenterSession();
  if (!session) return NextResponse.json({ error: "No autorizado." }, { status: 403 });

  try {
    const { channel: rawChannel, conversationId, messageId, attachmentId } = await context.params;
    const channel = parseSocialChannel(rawChannel);
    if (!/^\d+$/.test(conversationId) || !validOpaqueId(messageId) || !validOpaqueId(attachmentId)) {
      throw new SocialInboxError("Adjunto no válido.", 400);
    }
    await requireSocialQueueAccess(session, channel, conversationId);
    const scope = socialAttachmentScope(channel);
    const file = await findSocialAttachment(channel, conversationId, messageId, attachmentId);
    if (!file) throw new SocialInboxError("Adjunto no disponible.", 404);

    if (request.nextUrl.searchParams.get("preview") === "1") {
      return await inboxPreviewResponse(request, [scope, conversationId, messageId, file],
        () => fetchAttachment(file, null), async () => {
          await requireSocialQueueAccess(session, channel, conversationId);
          return true;
        });
    }

    if (socialAttachmentKind(file)==="audio" && request.nextUrl.searchParams.get("play")==="mp3") {
      return await playVoice(await fetchAttachment(file,null),request,async()=>{
        await requireSocialQueueAccess(session,channel,conversationId);
        return true;
      },headOnly);
    }
    const upstream = await fetchAttachment(file, requestedRange(request));
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      throw new SocialInboxError("El proveedor no pudo entregar el adjunto.", 502);
    }
    if (headOnly) await upstream.body?.cancel();
    return new NextResponse(headOnly ? null : upstream.body, { status: upstream.status, headers: outputHeaders(upstream, file) });
  } catch (error) {
    return failure(error);
  }
}

export async function GET(request: NextRequest, context: Context) {
  return serve(request, context, false);
}

export async function HEAD(request: NextRequest, context: Context) {
  return serve(request, context, true);
}
