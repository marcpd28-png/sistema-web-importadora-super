"use client";

import { useEffect, useState } from "react";
import { Bell, MessageCircle, Phone } from "lucide-react";
import { canRing, prepareRingtone } from "@/components/call-ringtone";
import styles from "./assistant-workspace.module.css";

const url = "/api/shop-assistant/call-alerts";
const storageKey = "importaciones-super:call-alerts";
const workerUrl = "/asistente-sw.js?v=3";
type Choice = { calls: boolean; messages: boolean };
type Preference = Choice & { session: string; binding: string; expiresAt: number; days?: 1 | 30 };
type Joining = { session: string; permission: Promise<NotificationPermission> };

function preference(): Preference | null {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    // The earlier settings dialog only requested permission for calls.
    return saved ? { calls: true, messages: false, ...saved } : null;
  }
  catch { return null; }
}

export function notificationSession() {
  const saved = preference();
  if (!saved || Date.now() >= saved.expiresAt || !["#llamada=", "#mensaje="].some(prefix => location.hash === prefix + saved.binding)) return null;
  history.replaceState(history.state, "", location.pathname + location.search);
  return saved.session;
}

export function supportHint() {
  const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (apple && !matchMedia("(display-mode: standalone)").matches &&
      !(navigator as Navigator & { standalone?: boolean }).standalone) {
    return "Para recibir avisos en iPhone o iPad, abre el chat en Safari. Toca Compartir → Añadir a pantalla de inicio → Añadir. Abre el icono Chat Super y permite las notificaciones.";
  }
  if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return "Abre el chat en un navegador compatible, como Chrome en Android o Safari en iPhone con iOS 16.4 o posterior.";
  }
  if (Notification.permission === "denied") return "Los avisos están bloqueados. Permite las notificaciones para esta tienda en los ajustes del navegador.";
  return "";
}

// Request permission during the submit gesture, before contact lookup. Bind only
// after the server returns the actual chat, which can be a recovered session.
export async function requestChatPermission(): Promise<NotificationPermission> {
  try {
    if (supportHint()) return "denied";
    prepareRingtone();
    return Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  } catch { return "default"; }
}

export function JoinAlerts() {
  const help = supportHint();
  if (help) return <p role="note" className={styles.joinHelp}>{help}</p>;
  return <label className={styles.joinAlerts}>
    <input type="checkbox" name="joinAlerts" defaultChecked />
    <span>Recibir avisos de mensajes y llamadas
      <small>Durante 30 días, incluso con el chat cerrado. Si tu navegador pregunta, toca «Permitir».</small>
    </span>
  </label>;
}

async function register(session: string, binding: string, subscription: PushSubscription, choice: Choice, days: 1 | 30) {
  const result = await fetch(url, {
    method: "POST", cache: "no-store", signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json", "x-web-session": session },
    body: JSON.stringify({ action: "enable", binding, subscription: subscription.toJSON(),
      calls: choice.calls, messages: choice.messages, days }),
  });
  if (!result.ok) throw new Error();
  const data = await result.json();
  if (!data.enabled || !Number.isFinite(data.expiresAt)) throw new Error();
  return { session, binding, expiresAt: data.expiresAt, calls: choice.calls, messages: choice.messages, days };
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

export function useChatAlerts(session: string | null) {
  const [active, setActive] = useState<Preference | null>(null);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState("");
  const current = active?.session === session ? active : null;
  const enabled = !!current;
  useEffect(() => {
    if (!current) return;
    let timer: number;
    function expire() {
      const left = current!.expiresAt - Date.now();
      if (left > 0) {
        timer = window.setTimeout(expire, Math.min(left, 86400000));
        return;
      }
      setActive(null);
      setHint("Tus avisos vencieron. Vuelve a activarlos en este dispositivo.");
    }
    timer = window.setTimeout(expire, Math.max(0, Math.min(86400000, current.expiresAt - Date.now())));
    return () => window.clearTimeout(timer);
  }, [current]);
  useEffect(() => {
    if (!session) return;
    const saved = preference();
    let cancelled = false;
    async function restore() {
      if (!saved || saved.session !== session || supportHint() || Notification.permission !== "granted") return;
      if (saved.expiresAt <= Date.now()) { await forget(saved.session); return; }
      const worker = await navigator.serviceWorker.register(workerUrl, { scope: "/asistente", updateViaCache: "none" });
      const subscription = await worker.pushManager.getSubscription();
      if (!subscription || cancelled || preference()?.binding !== saved.binding) return;
      // The gateway or the server may have removed this endpoint since the last visit.
      const updated = await register(saved.session, saved.binding, subscription, saved, saved.days ?? 1);
      if (!cancelled && preference()?.binding === saved.binding) {
        localStorage.setItem(storageKey, JSON.stringify(updated));
        setActive(updated);
      }
    }
    void restore().catch(() => {
      if (!cancelled) setHint("No pudimos confirmar tus avisos. Vuelve a activarlos.");
    });
    const receive = (event: MessageEvent) => {
      if (event.data?.type !== "call-device") return;
      const device = preference();
      const matches = device?.session === session && device?.binding === event.data.binding;
      event.ports[0]?.postMessage(matches && (!event.data.checkSound || canRing()));
    };
    const clearRead = () => {
      const device = preference();
      if (document.hidden || device?.session !== session || !device.messages) return;
      void navigator.serviceWorker?.getRegistration("/asistente").then(async worker => {
        const notices = await worker?.getNotifications({ tag: "super-advisor-message" });
        notices?.forEach(notice => { if (notice.data?.binding === device.binding) notice.close(); });
      }).catch(() => {});
    };
    clearRead();
    document.addEventListener("visibilitychange", clearRead);
    navigator.serviceWorker?.addEventListener("message", receive);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", clearRead);
      navigator.serviceWorker?.removeEventListener("message", receive);
    };
  }, [session]);

  async function testAlert() {
    if (!session || !current || busy) return;
    const testId = crypto.randomUUID();
    const controller = new AbortController();
    setBusy(true);
    setHint("Esperando el aviso de prueba en este dispositivo…");
    try {
      const registration = await navigator.serviceWorker.getRegistration("/asistente");
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription || supportHint()) {
        setActive(null);
        setHint(supportHint() || "La suscripción venció. Activa los avisos de nuevo.");
        return;
      }
      const received = new Promise<boolean>(resolve => {
        navigator.serviceWorker.addEventListener("message", event => {
          if (event.data?.type === "super-alert-received" && event.data.testId === testId) resolve(true);
        }, { signal: controller.signal });
        const timer = window.setTimeout(() => resolve(false), 18000);
        controller.signal.addEventListener("abort", () => window.clearTimeout(timer));
      });
      const response = await fetch(url, {
        method: "POST", cache: "no-store", signal: AbortSignal.timeout(12000),
        headers: { "Content-Type": "application/json", "x-web-session": session },
        body: JSON.stringify({ action: "test", binding: current.binding, endpoint: subscription.endpoint, testId }),
      });
      if (response.status === 429) { setHint("Espera un minuto antes de repetir la prueba."); return; }
      const { result } = await response.json();
      if (result === "missing") {
        await forget(session);
        setActive(null);
        setHint("La suscripción ya no está disponible. Vuelve a activar los avisos.");
        return;
      }
      if (result !== "accepted") throw new Error();
      setHint(await received
        ? "Este navegador recibió la prueba. Si no viste el aviso, revisa las notificaciones y el modo No molestar del celular."
        : "El servicio aceptó el aviso, pero este navegador aún no confirmó la recepción. Revisa tu conexión y los permisos del celular.");
    } catch {
      setHint("No se pudo enviar la prueba. Revisa tu conexión y vuelve a intentarlo.");
    } finally {
      controller.abort();
      setBusy(false);
    }
  }

  async function save(choice: Choice, joining?: Joining) {
    const target = joining?.session ?? session;
    if (!target || busy) return;
    setHint("");
    setBusy(true);
    try {
      if (!choice.calls && !choice.messages) {
        await forget(target);
        setActive(null);
        setHint("Avisos desactivados en este celular.");
        return;
      }
      if (await (joining?.permission ?? requestChatPermission()) !== "granted") {
        setHint(supportHint() || "No activaste los avisos. Puedes volver a intentarlo cuando quieras.");
        return;
      }
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error();
      const { publicKey } = await response.json();
      // The chat also opens under /catalogo, outside this worker's scope.
      const worker = await navigator.serviceWorker.register(workerUrl, { scope: "/asistente", updateViaCache: "none" });
      if (!worker.active) {
        const pending = worker.installing || worker.waiting;
        if (!pending) throw new Error();
        await new Promise<void>((resolve, reject) => {
          const timeout = window.setTimeout(() => finish(false), 12000);
          function finish(ok: boolean) {
            window.clearTimeout(timeout);
            pending?.removeEventListener("statechange", check);
            if (ok) resolve(); else reject(new Error());
          }
          function check() {
            if (pending?.state === "activated") finish(true);
            else if (pending?.state === "redundant") finish(false);
          }
          pending.addEventListener("statechange", check);
          check();
        });
      }
      const manager = worker.pushManager;
      const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/") + "="), c => c.charCodeAt(0));
      let subscription = await manager.getSubscription();
      const previousKey = subscription?.options?.applicationServerKey;
      if (subscription && previousKey && !new Uint8Array(previousKey).every((byte, i) => byte === key[i])) {
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription ??= await manager.subscribe({
        userVisibleOnly: true, applicationServerKey: key,
      });
      const next = await register(target, current?.session === target ? current.binding : crypto.randomUUID(), subscription, choice, 30);
      localStorage.setItem(storageKey, JSON.stringify(next));
      setActive(next);
      setHint("Avisos guardados. Toca «Probar notificaciones» para comprobar que llegan a este dispositivo.");
    } catch {
      setHint(supportHint() || "No pudimos cambiar los avisos. Usa una pestaña normal, sin modo incógnito, y revisa tu conexión.");
    } finally {
      setBusy(false);
    }
  }
  return { enabled, current, busy, hint, save, testAlert, clear: () => setHint(""),
    reset: () => { if (session) void forget(session).catch(() => {}); setActive(null); setHint(""); } };
}

export function ChatAlertSettings({ alerts, close }: {
  alerts: ReturnType<typeof useChatAlerts>; close: () => void;
}) {
  const help = supportHint();
  const [choice, setChoice] = useState<Choice>({
    calls: alerts.current?.calls ?? true,
    messages: alerts.current?.messages ?? true,
  });
  const any = choice.calls || choice.messages;
  const same = alerts.current?.calls === choice.calls && alerts.current.messages === choice.messages;
  function toggle(field: keyof Choice) {
    alerts.clear();
    setChoice(value => ({ ...value, [field]: !value[field] }));
  }

  return <div className={styles.contactForm}>
    <h2><Bell size={21} /> Notificaciones</h2>
    <p>Elige qué quieres recibir en este celular aunque cierres el chat.</p>
    <div className={styles.alertChoices}>
      <button type="button" role="switch" aria-checked={choice.messages} disabled={alerts.busy} onClick={() => toggle("messages")}>
        <MessageCircle size={20} /> Mensajes del asesor
      </button>
      <button type="button" role="switch" aria-checked={choice.calls} disabled={alerts.busy} onClick={() => toggle("calls")}>
        <Phone size={19} /> Llamadas y videollamadas
      </button>
    </div>
    <p>Los avisos no muestran el contenido del mensaje. Duran {same && alerts.current?.days !== 30 ? "24 horas" : "30 días"} y se renuevan al volver antes de que venzan.</p>
    {(alerts.hint || help) && <p role="status">{alerts.hint || help}</p>}
    {(!help || !any) && !same && <button type="button" className={styles.primary}
      onClick={() => void alerts.save(choice)} disabled={alerts.busy || (!alerts.enabled && !any)}>
      {alerts.busy ? "Guardando…" : !any && alerts.enabled ? "Desactivar avisos" : alerts.enabled ? "Guardar cambios" : "Activar avisos"}
    </button>}
    {alerts.enabled && same && <button type="button" className={styles.primary} disabled={alerts.busy}
      onClick={() => void alerts.testAlert()}>Probar notificaciones</button>}
    {alerts.enabled && same && <button type="button" disabled={alerts.busy}
      onClick={() => { const none = { calls: false, messages: false }; setChoice(none); void alerts.save(none); }}>
      Desactivar avisos
    </button>}
    <button type="button" onClick={close} disabled={alerts.busy}>Volver al chat</button>
  </div>;
}
