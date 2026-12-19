export type ReplyCounts = { total: number; byAdvisor?: Record<string, number> };
export type ReplyWait = { needsReply?: boolean | null; activityAt?: number; pendingSince?: number | null };

export function localReplyWait(value: Date | string | null): ReplyWait {
  const pendingSince = value == null ? null : new Date(value).getTime();
  return { needsReply: Number.isFinite(pendingSince), pendingSince };
}

export function isReplyOverdue(chat: ReplyWait, now: number) {
  const since = chat.pendingSince ?? chat.activityAt;
  return chat.needsReply === true && since != null && now - since > 24 * 60 * 60 * 1000;
}

export function formatReplyWait(since: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - since) / 60000));
  if (minutes < 1) return "< 1 min";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  return [days && `${days} d`, hours && `${hours} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(" ");
}
