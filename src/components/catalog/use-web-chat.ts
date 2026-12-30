"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { savedWebSession } from "@/lib/web-assistant-session";
import { presenceInterval } from "@/lib/web-presence";

import type { ShopAssistantReply } from "@/lib/shop-assistant-types";

type AgentMessage = ShopAssistantReply & { status?: never; id: string; text: string; role: "assistant"; agent: true; createdAt: string };
type Snapshot = { sessionId: string; hasContact?: boolean; mode: "bot" | "waiting" | "advisor"; messages: AgentMessage[];
  incoming?: { id: string; video: boolean; name: string } };

// Stream frames are wakeups only. The snapshot also recovers missed messages
// after reconnect, browser sleep or a deployment to another server process.
export function useWebChat<T extends { id: string; createdAt?: string }>(
  sessionId: string | null, messages: T[], open = true, onContactMissing?: (active: false) => void,
) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const syncNow = useRef<(() => Promise<void>) | null>(null);
  const refresh = useCallback(() => { void syncNow.current?.(); }, []);
  const enabled = open && (messages.length > 0 || !!onContactMissing);
  useEffect(() => {
    if (!enabled || !sessionId || !globalThis.crypto?.randomUUID) return;
    const id = crypto.randomUUID();
    let seq = 0;
    let visible = false;
    const notify = (active: boolean) => {
      if (!active && !visible) return;
      visible = active;
      void fetch("/api/shop-assistant/presence", {
        method: "POST", redirect: "error", keepalive: !active,
        headers: {
          "x-web-session": sessionId, "x-chat-tab": id, "x-chat-seq": String(++seq),
          "x-chat-state": active ? "visible" : "hidden",
        },
      }).catch(() => { /* A lost connection expires on its own. */ });
    };
    const sync = () => notify(document.visibilityState === "visible");
    const leave = () => notify(false);
    sync();
    const timer = window.setInterval(sync, presenceInterval);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("pagehide", leave);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("online", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [enabled, sessionId]);
  useEffect(() => {
    if (!sessionId || !enabled) return;
    const headers = { "x-web-session": sessionId };
    const controller = new AbortController();
    const { signal } = controller;
    let updating = false;
    let queued = false;
    let lastSync = 0;
    let connected = false;
    let retry: number | undefined;
    let syncRequest: AbortController | undefined;
    let human = false;
    let stream: AbortController | undefined;
    // All personal tabs share one stream. Private links stay independent.
    // Only wakeups travel over this channel, never messages or session IDs.
    const channel = sessionId === savedWebSession() && navigator.locks && typeof BroadcastChannel !== "undefined"
      ? new BroadcastChannel("super-web-chat-events") : null;
    if (channel) channel.onmessage = () => {
      if (document.hidden || signal.aborted) return;
      connected = true;
      void sync();
    };
    async function sync() {
      if (signal.aborted || document.hidden) return;
      if (updating) { queued = true; return; }
      updating = true;
      syncRequest = new AbortController();
      const timeout = window.setTimeout(() => syncRequest?.abort(), 12000);
      try {
        const response = await fetch("/api/shop-assistant/history?live=1", {
          cache: "no-store", headers, signal: syncRequest.signal,
        });
        if (!response.ok) return;
        const data: Snapshot = await response.json();
        if (signal.aborted || !Array.isArray(data.messages)) return;
        // An archived session must complete the contact form before it can send again.
        if (data.hasContact === false && onContactMissing) {
          onContactMissing(false);
          return;
        }
        lastSync = Date.now();
        human = data.mode !== "bot";
        setSnapshot(previous => {
          if (previous?.sessionId === sessionId && previous.mode === data.mode && previous.incoming?.id === data.incoming?.id &&
              previous.messages.length === data.messages.length &&
              previous.messages.every((m, i) => m.id === data.messages[i].id &&
                m.paymentSheet === data.messages[i].paymentSheet &&
                m.proofFor === data.messages[i].proofFor &&
                m.replacedSheet === data.messages[i].replacedSheet &&
                m.requestErpQuote === data.messages[i].requestErpQuote &&
                m.erpDocument === data.messages[i].erpDocument &&
                m.paymentReported === data.messages[i].paymentReported && m.text === data.messages[i].text)) return previous;
          return { ...data, sessionId: headers["x-web-session"] };
        });
      } catch { /* the fallback timer will retry */ }
      finally {
        window.clearTimeout(timeout);
        updating = false;
        if (queued) { queued = false; void sync(); }
      }
    }
    async function listen(streamSignal: AbortSignal) {
      const response = await fetch("/api/shop-assistant/events", { headers, signal: streamSignal, cache: "no-store" });
      if (!response.ok || !response.body) return;
      const reader = response.body.getReader();
      while (!streamSignal.aborted) {
        const { done } = await reader.read();
        if (done || streamSignal.aborted) break;
        connected = true;
        channel?.postMessage("refresh");
        void sync();
      }
    }
    async function connect() {
      if (signal.aborted || document.hidden || stream) return;
      const connection = new AbortController();
      stream = connection;
      try {
        if (channel) {
          await navigator.locks.request(channel.name, { signal: connection.signal }, () => listen(connection.signal));
        } else await listen(connection.signal);
      } catch { /* reconnect after transient network failures */ }
      finally {
        connected = false;
        stream = undefined;
        if (!signal.aborted && !document.hidden) retry = window.setTimeout(connect, 3000);
      }
    }
    function resume() {
      window.clearTimeout(retry);
      if (document.hidden) { stream?.abort(); return; }
      void sync();
      void connect();
    }
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    const fallback = window.setInterval(() => {
      if (Date.now() - lastSync > (connected ? (human ? 4500 : 22000) : 1500)) void sync();
    }, 2000);
    syncNow.current = sync;
    void sync();
    void connect();
    return () => {
      syncNow.current = null;
      controller.abort();
      syncRequest?.abort();
      stream?.abort();
      channel?.close();
      window.clearInterval(fallback);
      window.clearTimeout(retry);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [sessionId, enabled, onContactMissing]);

  const current = snapshot?.sessionId === sessionId ? snapshot : undefined;
  const timeline = useMemo(() => {
    if (!current?.messages.length) return messages;
    const known = new Set(messages.map(m => m.id));
    const additions = current.messages.filter(m => !known.has(m.id));
    // A restored payment image must disappear as soon as a report, payment
    // or cancellation arrives, including in a second open tab.
    const originals = messages.map(m => !m.id.startsWith("astra-payment-") && !m.id.startsWith("astra-balance-") ? m :
      current.messages.find(fresh => fresh.id === m.id) ?? m);
    return [...originals, ...additions].sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""));
  }, [messages, current]);
  const label = current?.mode === "advisor" ? "Te atiende un asesor" :
    current?.mode === "waiting" ? "Esperando asesor" : "";
  return { timeline, label, incoming: current?.incoming, refresh };
}
