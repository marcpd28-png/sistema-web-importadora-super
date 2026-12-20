"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export const unreadChanged = "messaging:unread-changed";

const emptyCounts = { total: 0, whatsapp: 0, web: 0, corrections: 0, paymentReviews: 0 };
const UnreadCounts = createContext(emptyCounts);

export function useUnreadCounts() {
  return useContext(UnreadCounts);
}

// The panel menu and its channel switcher share a single refresh cycle.
export function UnreadCountsProvider({ children, enabled = true }: { children: ReactNode; enabled?: boolean }) {
  const [counts, setCounts] = useState(emptyCounts);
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
        if (!request.signal.aborted) setCounts(data);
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
  return <UnreadCounts.Provider value={enabled ? counts : emptyCounts}>{children}</UnreadCounts.Provider>;
}
