"use client";

import { useSyncExternalStore } from "react";
import { initialFacebookDemoState, parseFacebookDemoState, type FacebookDemoState } from "@/lib/facebook-comments-demo";

const KEY = "super:facebook-comments:local-demo:v1";
const EVENT = "super:facebook-comments:demo-change";
let cachedRaw: string | null | undefined;
let cachedState = initialFacebookDemoState;
let memoryOnly = false;
function read() {
  if (memoryOnly) return cachedState;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== cachedRaw) { cachedRaw = raw; cachedState = parseFacebookDemoState(raw); }
  } catch { memoryOnly = true; }
  return cachedState;
}
function subscribe(callback: () => void) {
  const onStorage = (event: StorageEvent) => { if (event.key === KEY || event.key === null) callback(); };
  window.addEventListener("storage", onStorage);
  window.addEventListener(EVENT, callback);
  return () => { window.removeEventListener("storage", onStorage); window.removeEventListener(EVENT, callback); };
}
export function updateFacebookDemo(update: (state: FacebookDemoState) => FacebookDemoState) {
  const next = update(read());
  cachedState = next;
  cachedRaw = JSON.stringify(next);
  try { localStorage.setItem(KEY, cachedRaw); memoryOnly = false; } catch { memoryOnly = true; }
  window.dispatchEvent(new Event(EVENT));
  return !memoryOnly;
}
export function useFacebookDemo() {
  return useSyncExternalStore(subscribe, read, () => initialFacebookDemoState);
}
