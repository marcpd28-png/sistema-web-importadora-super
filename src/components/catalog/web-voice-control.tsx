"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, SendHorizontal, Trash2 } from "lucide-react";
import { AudioRecorder } from "@/components/admin/messages/AudioRecorder";
import styles from "./assistant-workspace.module.css";

export type SendVoice = (file: File, requestId: string) => Promise<void>;

export function WebVoiceControl({ busy, send, newId, closeEmojis, covered }: {
  busy: boolean; send: SendVoice; newId: () => string; closeEmojis: () => void; covered: boolean;
}) {
  const [recording, setRecording] = useState(false);
  const [draft, setDraft] = useState<{ file: File; url: string; key: string }>();
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const preview = useRef<HTMLAudioElement>(null);
  const locked = useRef(false);
  useEffect(() => () => { if (draft) URL.revokeObjectURL(draft.url); }, [draft]);

  async function upload() {
    if (locked.current || !draft || busy) return;
    locked.current = true;
    preview.current?.pause();
    setSending(true);
    setError(null);
    try {
      await send(draft.file, draft.key);
      setDraft(undefined);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No pudimos enviar el audio. Inténtalo otra vez.");
    } finally {
      locked.current = false;
      setSending(false);
    }
  }

  return <>
    {error && <div className={styles.voiceError} role="alert">{error}</div>}
    {draft ? <div className={styles.voiceControls}>
      <small role="status">{sending ? "Enviando nota de voz…" : "Escucha tu nota antes de enviarla a un asesor."}</small>
      <button type="button" disabled={sending} onClick={() => { setError(null); setDraft(undefined); }}
        aria-label="Eliminar nota de voz"><Trash2 size={22} /></button>
      <audio ref={preview} controls src={draft.url} aria-label="Escuchar grabación" />
      <button type="button" className={styles.send} disabled={busy || sending} onClick={() => void upload()} aria-label="Enviar nota de voz">
        {sending ? <Loader2 size={20} /> : <SendHorizontal size={24} />}
      </button>
    </div> : <div className={recording ? styles.voiceControls : styles.microphone}>
      <AudioRecorder disabled={busy} covered={covered}
        onBusyChange={value => { setRecording(value); if (value) closeEmojis(); }}
        onError={setError}
        onRecorded={file => setDraft({ file, url: URL.createObjectURL(file), key: newId() })} />
    </div>}
  </>;
}

// Request only visible notes. Never put the session credential into an audio
// URL, analytics, a link or the advisor's message metadata.
export function SentVoice({ sessionId, voiceId }: { sessionId: string; voiceId: string }) {
  const player = useRef<HTMLAudioElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const audio = player.current!;
    const controller = new AbortController();
    let url: string | undefined;
    async function load() {
      try {
        const response = await fetch("/api/shop-assistant/voice?id=" + encodeURIComponent(voiceId), {
          headers: { "x-web-session": sessionId }, cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        audio.src = url;
      } catch { if (!controller.signal.aborted) setFailed(true); }
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void load();
    });
    observer.observe(audio);
    return () => {
      observer.disconnect();
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [sessionId, voiceId, attempt]);

  return <>
    <audio className={styles.sentVoice} controls ref={player} aria-label="Nota de voz enviada" />
    {failed && <button type="button" onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>Reintentar audio</button>}
  </>;
}
