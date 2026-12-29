"use client";

import { useEffect, useState } from "react";
import { CircleAlert, Clock3, Reply } from "lucide-react";
import { formatReplyWait, type ReplyCounts, type ReplyWait } from "@/lib/inbox-wait";
import styles from "./ReplyWait.module.css";

export function useReplyClock(intervalMs = 15000) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => { if (!document.hidden) setNow(Date.now()); };
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [intervalMs]);
  return now;
}

const waitStart = new Intl.DateTimeFormat("es-PE", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Lima" });
export function ReplyBadge({ overdue }: { overdue: boolean }) {
  const Icon = overdue ? CircleAlert : Reply;
  return <span className={styles.needsReply} title={overdue ? "Más de 24 horas sin respuesta" : undefined}>
    <Icon size={13} aria-hidden="true" />Por responder
  </span>;
}

export function WaitTime({ chat, now }: { chat: ReplyWait; now: number }) {
  const since = chat.pendingSince ?? chat.activityAt;
  if (!chat.needsReply || !since || !now) return null;
  const duration = formatReplyWait(since, now);
  return <time className={styles.waitTime} dateTime={new Date(since).toISOString()}
    title={`Pendiente desde el ${waitStart.format(since)} (Lima)`} aria-label={`En espera ${duration}`}>
    <Clock3 size={14} aria-hidden="true" />{duration}
  </time>;
}

export function replyCount(counts: ReplyCounts | undefined, id: string) {
  if (!counts) return "…";
  return id ? counts.byAdvisor?.[id] ?? 0 : counts.total;
}

export function ReplyFilter({ active, count, onClick, withoutHuman, onWithoutHuman }: {
  active: boolean; count: number | string; onClick: () => void;
  withoutHuman: boolean; onWithoutHuman: () => void;
}) {
  const button = (selected: boolean) =>
    `messages-filter-btn messages-view-tab ${styles.replyFilter} ${selected ? "active" : ""}`;
  return <div className={styles.replyViews}>
    <button type="button" aria-pressed={active} className={button(active)} onClick={onClick}>
      <Reply size={16} aria-hidden="true" />Por responder
      <span className={styles.replyCount}>{count}</span>
    </button>
    <button type="button" aria-pressed={withoutHuman} className={button(withoutHuman)}
      title="Sin respuesta del equipo, aunque haya respondido el bot" onClick={onWithoutHuman}>
      Sin atención humana
    </button>
  </div>;
}

export function ReplyAdvisorFilters({ advisors, counts, disabled, selected, onSelect }: {
  advisors: { id: string; name: string }[];
  counts?: ReplyCounts;
  disabled?: boolean;
  selected: string;
  onSelect: (id: string) => void;
}) {
  return <div className={styles.replyAdvisors} role="group" aria-label="Por responder por asesora">
    {advisors.map(a =>
      <button key={a.id} type="button" disabled={disabled} aria-pressed={selected === a.id}
        onClick={() => onSelect(a.id)}>
        <span title={a.name}>{a.name}</span>
        <strong>{replyCount(counts, a.id)}</strong>
      </button>
    )}
  </div>;
}
