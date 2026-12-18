"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, Check } from "lucide-react";
import { canRing, prepareRingtone } from "@/components/call-ringtone";
import styles from "./assistant-workspace.module.css";

const url = "/api/shop-assistant/call-alerts";
const storageKey = "importaciones-super:call-alerts";
type Preference = { session: string; binding: string; expiresAt: number };

function preference(): Preference | null {
  try { return JSON.parse(localStorage.getItem(storageKey) || "null"); }
  catch { return null; }
}

export function notificationSession() {
  const saved = preference();
  if (!saved || Date.now() >= saved.expiresAt || location.hash !== "#llamada=" + saved.binding) return null;
  history.replaceState(history.state, "", location.pathname + location.search);
  return saved.session;
}

function supportHint() {
  const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (apple && !matchMedia("(display-mode: standalone)").matches &&
      !(navigator as Navigator & { standalone?: boolean }).standalone) {
    return "En iPhone o iPad, abre el chat en Safari, toca Compartir y elige «Añadir a pantalla de inicio». Entra desde ese icono y activa los avisos antes de iniciar la conversación.";
  }
  if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return "Abre el chat en un navegador compatible, como Chrome en Android o Safari en iPhone con iOS 16.4 o posterior.";
  }
  if (Notification.permission === "denied") return "Los avisos están bloqueados. Permite las notificaciones para esta tienda en los ajustes del navegador.";
  return "";
}

async function register(session: string, binding: string, subscription: PushSubscription) {
  const result = await fetch(url, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json", "x-web-session": session },
    body: JSON.stringify({ action: "enable", binding, subscription: subscription.toJSON() }),
  });
  if (!result.ok) throw new Error();
  const data = await result.json();
  if (!data.enabled || !Number.isFinite(data.expiresAt)) throw new Error();
  return { session, binding, expiresAt: data.expiresAt };
}

async function forget(session: string) {
  const saved = preference();
  if (!saved || saved.session !== session) return;
  localStorage.removeItem(storageKey);
  const remove = fetch(url, {
    method: "POST", keepalive: true,
    headers: { "Content-Type": "application/json", "x-web-session": session },
    body: JSON.stringify({ action: "disable", binding: saved.binding }),
  }).then(response => response.ok).catch(() => false);
  const unsubscribe = async () => {
    const worker = await navigator.serviceWorker?.getRegistration("/asistente");
    const subscription = await worker?.pushManager.getSubscription();
    if (preference()) return false;
    return !subscription || await subscription.unsubscribe();
  };
  const [removed, unsubscribed] = await Promise.all([remove, unsubscribe().catch(() => false)]);
  if (!removed && !unsubscribed) {
    if (!preference()) localStorage.setItem(storageKey, JSON.stringify(saved));
    throw new Error();
  }
}

export function useCallAlerts(session: string | null) {
  const [enabledFor, setEnabledFor] = useState("");
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState("");
  const enabled = !!session && session === enabledFor;
  useEffect(() => {
    if (!session) return;
    const saved = preference();
    let cancelled = false;
    async function restore() {
      if (!saved || saved.session !== session || supportHint() || Notification.permission !== "granted") return;
      if (saved.expiresAt <= Date.now()) { await forget(saved.session); return; }
      const worker = await navigator.serviceWorker.register("/asistente-sw.js", { scope: "/asistente", updateViaCache: "none" });
      const subscription = await worker.pushManager.getSubscription();
      if (!subscription || cancelled || preference()?.binding !== saved.binding) return;
      setEnabledFor(saved.session);
      if (saved.expiresAt < Date.now() + 82800000) {
        const updated = await register(saved.session, saved.binding, subscription);
        if (!cancelled && preference()?.binding === saved.binding) localStorage.setItem(storageKey, JSON.stringify(updated));
      }
    }
    void restore().catch(() => {});
    const receive = (event: MessageEvent) => {
      if (event.data?.type !== "call-device") return;
      const device = preference();
      const matches = device?.session === session && device?.binding === event.data.binding;
      event.ports[0]?.postMessage(matches && (!event.data.checkSound || canRing()));
    };
    navigator.serviceWorker?.addEventListener("message", receive);
    return () => {
      cancelled = true;
      navigator.serviceWorker?.removeEventListener("message", receive);
    };
  }, [session]);

  async function toggle() {
    if (!session || busy) return;
    setHint("");
    setBusy(true);
    try {
      if (enabled) {
        await forget(session);
        setEnabledFor("");
        setHint("Avisos desactivados en este celular.");
        return;
      }
      const message = supportHint();
      if (message) { setHint(message); return; }
      prepareRingtone();
      if (await Notification.requestPermission() !== "granted") {
        setHint(supportHint() || "No activaste los avisos. Puedes volver a intentarlo cuando quieras.");
        return;
      }
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error();
      const { publicKey } = await response.json();
      await navigator.serviceWorker.register("/asistente-sw.js", { scope: "/asistente", updateViaCache: "none" });
      const worker = await Promise.race([
        navigator.serviceWorker.ready, new Promise<never>((_, reject) => window.setTimeout(reject, 12000)),
      ]);
      const manager = worker.pushManager;
      const subscription = await manager.getSubscription() || await manager.subscribe({
        userVisibleOnly: true, applicationServerKey: publicKey,
      });
      const next = await register(session, crypto.randomUUID(), subscription);
      localStorage.setItem(storageKey, JSON.stringify(next));
      setEnabledFor(session);
      setHint("Listo. Puedes cerrar el chat y tocar la notificación para volver.");
    } catch {
      setHint(supportHint() || "No pudimos cambiar los avisos. Usa una pestaña normal, sin modo incógnito, y revisa tu conexión.");
    } finally {
      setBusy(false);
    }
  }
  return { enabled, busy, hint, toggle, clear: () => setHint(""),
    reset: () => { if (session) void forget(session).catch(() => {}); setEnabledFor(""); setHint(""); } };
}

export function CallAlertSettings({ alerts, close }: { alerts: ReturnType<typeof useCallAlerts>; close: () => void }) {
  const help = supportHint();
  return <div className={styles.contactForm}>
    <h2>{alerts.enabled ? <Check size={22} /> : <Bell size={22} />} Avisos de llamadas</h2>
    <p>{alerts.enabled ? "Recibirás avisos de este chat en este celular." :
      "Recibe llamadas y videollamadas del asesor incluso cuando cierres el chat."}</p>
    <p>El sonido depende de los ajustes del celular. Los avisos duran 24 horas y se renuevan al volver al chat. Una nueva consulta los desactiva.</p>
    {(alerts.hint || help) && <p role="status">{alerts.hint || help}</p>}
    {(!help || alerts.enabled) && <button type="button" className={styles.primary} onClick={() => void alerts.toggle()} disabled={alerts.busy}>
      {alerts.enabled ? <BellOff size={19} /> : <Bell size={19} />}
      {alerts.busy ? "Guardando…" : alerts.enabled ? "Desactivar avisos" : "Activar avisos"}
    </button>}
    <button type="button" onClick={close} disabled={alerts.busy}>Volver al chat</button>
  </div>;
}
