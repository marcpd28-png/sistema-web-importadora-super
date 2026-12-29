import { SocialInboxError, socialRequest, safeSocialMessage, type SocialMessage, type SocialPage } from "./social-inbox";

export type FacebookCommentsStatus = {
  pageName: string; pageId: string; appId: string; tokenValid: boolean;
  missingPermissions: string[]; appFeedSubscribed: boolean; pageFeedSubscribed: boolean;
  ready: boolean; checkedAt: string; reconnectUrl: string;
};
export type FacebookCommentThread = {
  id: string; name: string; preview: string | null; postId: string; archivedAt: string | null;
  lastActivityAt: string | null; botEnabled: boolean;
};
type ThreadBinding = FacebookCommentThread & { contactInboxId: string; inboxId: string };
export type FacebookCommentMessage = SocialMessage & { type: "comment"; sourceId: string | null; parentId: string | null };
export type FacebookCommentPost = { id: string; text: string; imageUrl: string | null; url: string | null; createdAt: string | null };

export async function commentsBridge<T>(path: string): Promise<T> {
  const token = process.env.FACEBOOK_COMMENTS_SERVICE_TOKEN;
  if (!token) throw new SocialInboxError("La conexión de comentarios aún no está configurada en este servidor.", 503);
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:19121${path}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(65000),
    });
  } catch { throw new SocialInboxError("No se pudo consultar el servicio de comentarios. Actualiza la bandeja.", 503); }
  const data = await response.json();
  if (!response.ok) throw new SocialInboxError(typeof data.error === "string" ? data.error : "No se pudieron consultar los comentarios.", response.status);
  return data as T;
}

export function validateCommentId(id: string) {
  if (!/^\d{1,25}$/.test(id)) throw new SocialInboxError("Identificador de comentario no válido.", 400);
  return id;
}

export function safeFacebookComment(message: FacebookCommentMessage, inboxId: string): FacebookCommentMessage | null {
  if (message.type !== "comment" || message.contactInboxId !== inboxId) return null;
  return { ...safeSocialMessage(message), type: "comment", sourceId: message.sourceId || null, parentId: message.parentId || null };
}

export async function loadFacebookComments(id: string, cursor?: string) {
  const binding = await commentsBridge<ThreadBinding>(`/threads/${validateCommentId(id)}`);
  const query = new URLSearchParams({ perPage: "50" });
  if (cursor) { if (cursor.length > 2000) throw new SocialInboxError("Cursor no válido.", 400); query.set("cursor", cursor); }
  const result = await socialRequest<SocialPage<FacebookCommentMessage>>(`/conversations/${id}/messages?${query}`);
  return { thread: { id: binding.id, name: binding.name, postId: binding.postId, archivedAt: binding.archivedAt, botEnabled: binding.botEnabled },
    data: result.data.map(message => safeFacebookComment(message, binding.contactInboxId)).filter((message): message is FacebookCommentMessage => Boolean(message)), nextCursor: result.nextCursor };
}

export async function replyToFacebookComment(input: { conversationId: string; messageId: string; text: string; requestId: string }) {
  const { conversationId, messageId, text, requestId } = input;
  validateCommentId(conversationId); validateCommentId(messageId);
  if (!text.trim() || text.trim().length > 1000 || !/^[0-9a-f-]{36}$/i.test(requestId)) throw new SocialInboxError("Respuesta no válida.", 400);
  const path = `/threads/${conversationId}/prepare?messageId=${messageId}`;
  const before = await commentsBridge<ThreadBinding & { replyToMessageCreatedAt: string }>(path);
  await socialRequest(`/conversations/${conversationId}/disable-bot`, {}, `${requestId}:manual`);
  // Revalidate the exact comment, page and human ownership immediately before enqueueing.
  const binding = await commentsBridge<ThreadBinding & { replyToMessageCreatedAt: string }>(path);
  if (binding.botEnabled || binding.inboxId !== before.inboxId || binding.contactInboxId !== before.contactInboxId || binding.replyToMessageCreatedAt !== before.replyToMessageCreatedAt) {
    throw new SocialInboxError("Cambió el estado del hilo. Actualízalo antes de responder.", 409);
  }
  const message = await socialRequest<FacebookCommentMessage>(`/conversations/${conversationId}/messages`, {
    text: text.trim(), inboxId: binding.inboxId, replyToMessageId: messageId,
    replyToMessageCreatedAt: binding.replyToMessageCreatedAt, isPrivateReply: false,
  }, requestId);
  const safe = safeFacebookComment(message, binding.contactInboxId);
  if (!safe?.id) throw new SocialInboxError("No se pudo confirmar la respuesta. Revisa el hilo antes de volver a enviar.", 502);
  return safe;
}

export async function setFacebookCommentBot(id: string, enabled: boolean, requestId: string) {
  const path = `/threads/${validateCommentId(id)}`;
  const before = await commentsBridge<ThreadBinding>(path);
  if (before.id !== id || !before.postId || !before.contactInboxId || !before.inboxId ||
      typeof before.botEnabled !== "boolean") {
    throw new SocialInboxError("No se pudo verificar el hilo de Facebook.", 409);
  }
  if (before.botEnabled === enabled) return { botEnabled: enabled };
  const result = await socialRequest<{success?:boolean}>(
    `/conversations/${id}/${enabled ? "enable-bot" : "disable-bot"}`, {}, requestId,
  );
  const after = await commentsBridge<ThreadBinding>(path);
  if (!result?.success || after.id !== id || after.postId !== before.postId ||
      after.contactInboxId !== before.contactInboxId || after.inboxId !== before.inboxId ||
      after.botEnabled !== enabled) {
    throw new SocialInboxError("Facebook no confirmó el cambio de IA. Actualiza el hilo.", 409);
  }
  return { botEnabled: after.botEnabled };
}

export async function resolveFacebookThread(id: string, resolved: boolean, requestId: string) {
  await commentsBridge<ThreadBinding>(`/threads/${validateCommentId(id)}`);
  await socialRequest(`/conversations/${id}/${resolved ? "archive" : "unarchive"}`, {}, requestId);
  return commentsBridge<ThreadBinding>(`/threads/${id}`);
}
