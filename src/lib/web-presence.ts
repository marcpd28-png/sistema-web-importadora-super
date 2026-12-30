export const presenceInterval = 20_000;
const lifetime = 55_000;
export type WebPresence = {
  lastSeenAt: number;
  onlineSince: number | null;
  onlineUntil: number | null;
};

type Tab = { id: string; seq: number; visible: boolean; at: number };
export type PresenceEvent = Omit<Tab, "at">;
export type PresenceSnapshot = { tabs: Tab[]; onlineSince: Date | null };

// Keep short-lived exit markers so a late heartbeat cannot reopen a hidden tab.
// The server assigns timestamps. Random tab IDs are local to a single page load.
export function nextPresence(previous: PresenceSnapshot | null, event: PresenceEvent, now: number) {
  const recent = (previous?.tabs ?? []).filter(tab => tab.at + lifetime > now);
  const last = recent.find(tab => tab.id === event.id);
  if (last && last.seq >= event.seq) return null;
  const wasOnline = recent.some(tab => tab.visible);
  const tabs = [{ ...event, at: now }, ...recent.filter(tab => tab.id !== event.id)].slice(0, 32);
  const active = tabs.find(tab => tab.visible);
  return {
    tabs,
    lastSeenAt: new Date(now),
    onlineSince: active ? (wasOnline && previous?.onlineSince ? previous.onlineSince : new Date(now)) : null,
    onlineUntil: active ? new Date(active.at + lifetime) : null,
  };
}

const day = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", year: "numeric" });
const clock = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function presenceLabel(state: WebPresence, now: number, compact = false) {
  const online = state.onlineUntil !== null && state.onlineUntil > now && state.onlineSince !== null;
  const at = online ? state.onlineSince! : state.lastSeenAt;
  const date = day.format(at) === day.format(now) ? "" : day.format(at) + " ";
  const stamp = date + clock.format(at);
  if (online) return { online, text: "En línea desde " + stamp };
  const text = compact ? "Últ. conexión " + stamp
    : "Desconectado · Última conexión " + (date || "hoy ") + "a las " + clock.format(at);
  return { online, text };
}
