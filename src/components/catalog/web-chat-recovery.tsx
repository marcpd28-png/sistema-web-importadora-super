"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { MessageCircleMore } from "lucide-react";
import styles from "./assistant-workspace.module.css";

type Challenge = { browser: string; url: string };
class VerificationError extends Error {}

async function verify(body: object, signal: AbortSignal) {
  const response = await fetch("/api/shop-assistant/history", {
    method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  const data = await response.json();
  if (!response.ok) throw new VerificationError(data.error || "No se pudo verificar tu número.");
  return data;
}

export function WebChatRecovery({ phone, onOpen, onBack }: {
  phone: string; onOpen: (id: string) => void; onBack: () => void;
}) {
  const [challenge, setChallenge] = useState<Challenge>();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const open = useEffectEvent(onOpen);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // Preparing the link never sends a message. Only the customer can send it.
    const start = window.setTimeout(async () => {
      try {
        const data = await verify({ action: "recover", phone }, signal);
        if (!data.browser || !data.url?.startsWith("https://wa.me/")) throw new Error();
        if (!signal.aborted) setChallenge({ browser: data.browser, url: data.url });
      } catch (err) {
        if (!signal.aborted) setError(err instanceof VerificationError ? err.message : "No pudimos conectar con WhatsApp.");
      }
    }, 0);
    const expiry = window.setTimeout(() => {
      controller.abort();
      setError("La solicitud venció. Vuelve a intentarlo.");
    }, 300000);
    return () => {
      controller.abort();
      window.clearTimeout(start);
      window.clearTimeout(expiry);
    };
  }, [phone, attempt]);

  useEffect(() => {
    if (!challenge || !waiting || error) return;
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    const check = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const data = await verify({ action: "check", browser: challenge.browser }, signal);
        if (!signal.aborted && data.sessionId) open(data.sessionId);
      } catch (err) {
        if (!signal.aborted) setError(err instanceof VerificationError ? err.message : "Revisa tu conexión y vuelve a intentarlo.");
      } finally { pending = false; }
    };
    const timer = window.setInterval(check, 3500);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [challenge, waiting, error]);

  return <div className={styles.contactForm}>
    <h2><MessageCircleMore size={22} /> Recuperar mi chat</h2>
    <p>Para ver tu historial en este navegador, envía el mensaje de confirmación desde el WhatsApp terminado en <strong>{phone.slice(-4)}</strong>.</p>
    {error ? <>
      <p role="alert">{error}</p>
      <button className={styles.primary} type="button" onClick={() => {
        setChallenge(undefined);
        setWaiting(false);
        setError("");
        setAttempt(value => value + 1);
      }}>Volver a intentar</button>
    </> : challenge ? <>
      <a className={styles.primary} href={challenge.url} target="_blank" rel="noopener noreferrer"
        onClick={() => setWaiting(true)}>Confirmar por WhatsApp</a>
      {waiting && <p role="status">Cuando hayas enviado el mensaje, vuelve aquí. Tu chat se abrirá automáticamente.</p>}
    </> : <p role="status">Preparando la verificación…</p>}
    <button type="button" onClick={onBack}>Revisar mis datos</button>
  </div>;
}
