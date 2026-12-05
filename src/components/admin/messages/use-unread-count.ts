"use client";

import { useEffect, useState } from "react";

export const unreadChanged = "messaging:unread-changed";

export function useUnreadCount(enabled = true) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let controller: AbortController | undefined;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      controller?.abort();
      const request = new AbortController();
      controller = request;
      try {
        const response = await fetch("/api/admin/messaging-unread", { cache: "no-store", signal: request.signal });
        if (!response.ok) return;
        const data = await response.json();
        if (!request.signal.aborted) setCount(data.total);
      } catch {
        // Keep the last confirmed count until the next refresh.
      }
    };
    void refresh();
    const interval = window.setInterval(refresh, 10000);
    window.addEventListener(unreadChanged, refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller?.abort();
      window.clearInterval(interval);
      window.removeEventListener(unreadChanged, refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled]);
  return count;
}
