"use client";

import { useEffect, useRef, useState } from "react";
import { createInboxPoller } from "@/lib/inbox-poller";
import { presenceLabel, type WebPresence } from "@/lib/web-presence";
import styles from "./CustomerPresence.module.css";

type Result = { now: number; states: Record<string, WebPresence> };
type Listener = (state: WebPresence | undefined, now: number) => void;

// One request for the visible rows and header, independent of message pagination.
const visible = new Map<Listener, string>();
let poller: ReturnType<typeof createInboxPoller> | undefined;
async function refresh() {
  const ids = [...new Set(visible.values())];
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100);
      const response = await fetch("/api/mensajes/presencia", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batch), signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error();
      const { states, now }: Result = await response.json();
      for (const [listener, id] of visible) if (batch.includes(id)) listener(states[id], now);
    }
  } catch {
    for (const listener of visible.keys()) listener(undefined, 0);
    return false;
  }
}

function subscribe(id: string, listener: Listener) {
  visible.set(listener, id);
  if (!poller) {
    poller = createInboxPoller({ run: refresh, intervalMs: 5000, enabled: () => !document.hidden });
    document.addEventListener("visibilitychange", poller.wake);
  } else poller.wake();
  return () => {
    visible.delete(listener);
    if (poller && !visible.size) {
      document.removeEventListener("visibilitychange", poller.wake);
      poller.stop();
      poller = undefined;
    }
  };
}

export function CustomerPresence({ id, compact = false }: { id: string; compact?: boolean }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [label, setLabel] = useState<{ id: string; online: boolean; text: string; title: string }>();
  useEffect(() => {
    const row = anchor.current?.parentElement;
    if (!row || !/^web_[a-f0-9]{64}$/.test(id)) return;
    let unsubscribe: (() => void) | undefined;
    let mounted = true;
    const observer = new IntersectionObserver(entries => {
      if (!mounted) return;
      if (entries.at(-1)?.isIntersecting) {
        unsubscribe ??= subscribe(id, (state, now) => {
          setLabel(state ? { id, ...presenceLabel(state, now, compact), title: presenceLabel(state, now).text } : undefined);
        });
      } else {
        unsubscribe?.();
        unsubscribe = undefined;
        // Keep the row height stable while the user scrolls past it.
      }
    }, { rootMargin: "120px" });
    observer.observe(row);
    return () => { mounted = false; observer.disconnect(); unsubscribe?.(); };
  }, [id, compact]);
  const current = label?.id === id ? label : undefined;
  return <span ref={anchor} hidden={!current} className={current && styles.presence} data-online={current?.online}
    title={current && current.title + " (hora de Perú)"}>
    {current?.text}
  </span>;
}
