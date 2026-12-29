"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { ANALYTICS_CONSENT_KEY, isTrackedStorePath, prepareClarity } from "@/lib/clarity";
import { analyticsConsentEvent } from "@/lib/store-analytics-contract";
import styles from "./store-analytics.module.css";
import { clearStoreAnalyticsSession, trackStoreEvent } from "@/lib/store-analytics-client";

let memoryConsent: string | null = null;
let trackerLoaded = false;

function readConsent() {
  try { return localStorage.getItem(ANALYTICS_CONSENT_KEY); }
  catch { return memoryConsent; }
}

function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(analyticsConsentEvent, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(analyticsConsentEvent, callback);
  };
}

export function StoreAnalytics({ projectId }: { projectId: string }) {
  const pathname = usePathname();
  const consent = useSyncExternalStore(subscribe, readConsent, () => null);
  const allowed = isTrackedStorePath(pathname);
  const enabled = allowed && consent === "accepted";

  useLayoutEffect(() => {
    if (!enabled) {
      window.storeAnalyticsActive = false;
      if (window.clarity) {
        if (consent !== "accepted") {
          window.clarity("consentv2", { analytics_Storage: "denied", ad_Storage: "denied" });
        }
        window.clarity("stop");
      }
      return;
    }
    if (projectId) prepareClarity();
    // Loaded trackers resume when returning from an excluded route.
    if (trackerLoaded) window.clarity?.("start");
    window.clarity?.("consentv2", { analytics_Storage: "granted", ad_Storage: "denied" });
    window.storeAnalyticsActive = true;
    trackStoreEvent("page_view");
    function onClick(event: MouseEvent) {
      const anchor = event.target instanceof Element ? event.target.closest("a") : null;
      if (anchor && ["m.me", "www.messenger.com", "messenger.com"].includes(new URL(anchor.href, location.href).hostname)) trackStoreEvent("messenger_click");
    }
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("click", onClick);
      window.storeAnalyticsActive = false;
      window.clarity?.("stop");
    };
  }, [enabled, consent, pathname, projectId]);

  if (!enabled || !projectId) return null;

  return (
    <Script
      id="store-microsoft-clarity"
      src={`https://www.clarity.ms/tag/${projectId}`}
      strategy="afterInteractive"
      onReady={() => {
        trackerLoaded = true;
        // The visitor can reject or leave the store while the script downloads.
        if (readConsent() !== "accepted" || !isTrackedStorePath(window.location.pathname)) {
          window.storeAnalyticsActive = false;
          window.clarity?.("stop");
        } else {
          window.clarity?.("start");
          window.clarity?.("consentv2", { analytics_Storage: "granted", ad_Storage: "denied" });
          window.storeAnalyticsActive = true;
        }
      }}
    />
  );
}

export function StoreAnalyticsPreferences() {
  const consent = useSyncExternalStore(subscribe, readConsent, () => null);

  function choose(value: "accepted" | "rejected") {
    memoryConsent = value;
    if (value === "rejected") clearStoreAnalyticsSession();
    try { localStorage.setItem(ANALYTICS_CONSENT_KEY, value); } catch { /* Keep the choice for this page. */ }
    window.dispatchEvent(new Event(analyticsConsentEvent));
  }

  return (
    <div className={styles.actions} role="group" aria-label="Preferencias de analítica">
      <button type="button" aria-pressed={consent === "rejected"} onClick={() => choose("rejected")}>
        Rechazar analítica
      </button>
      <button type="button" aria-pressed={consent === "accepted"} onClick={() => choose("accepted")}>
        Aceptar analítica
      </button>
    </div>
  );
}
