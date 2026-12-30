"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight, Bell, ChevronLeft, ChevronRight, Pause, Play, PlusSquare, RotateCcw, Share, Star, Volume2,
} from "lucide-react";
import styles from "./chat-install.module.css";
import workspace from "./assistant-workspace.module.css";

export function mobileBrowser(): "apple" | "android" | null {
  if (typeof window === "undefined" || window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone) return null;
  if (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "apple";
  return /Android/i.test(navigator.userAgent) ? "android" : null;
}

export function useChatInstall() {
  const [guideFor, setGuideFor] = useState<string | null>(null);
  useEffect(() => {
    if (mobileBrowser() !== "android") return;
    // Keep Chrome's automatic install prompt out of the notification flow.
    const suppressInstall = (event: Event) => event.preventDefault();
    window.addEventListener("beforeinstallprompt", suppressInstall);
    return () => window.removeEventListener("beforeinstallprompt", suppressInstall);
  }, []);

  return { needsAppleGuide: mobileBrowser() === "apple", guideFor, open: setGuideFor, close: () => setGuideFor(null) };
}

export function InstallChoice() {
  return <label className={workspace.joinAlerts}>
    <input type="checkbox" name="installChat" defaultChecked />
    <span>Añadir Chat Super a mi pantalla de inicio
      <small>Al entrar verás cómo añadir el icono y recibir avisos de mensajes y llamadas.</small>
    </span>
  </label>;
}

function Pointer() {
  return <svg viewBox="0 0 42 20" width="42" height="20" className={styles.pointer}>
    <path d="M3 15 Q14 4 35 10 M27 2 L37 10 L26 17" fill="none" stroke="currentColor"
      strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function ChatInstallGuide({ close }: { close: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const embedded = /Instagram|FBAN|FBAV|Messenger|TikTok|WhatsApp|; wv\)/i.test(navigator.userAgent);

  useEffect(() => {
    const player = video.current;
    return () => player?.pause();
  }, []);

  function unavailable() {
    setFailed(true);
    setExpanded(true);
  }

  function togglePlayback() {
    const player = video.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    // iOS requires playback with sound to start directly from a user gesture.
    if (player.ended) player.currentTime = 0;
    if (!started) player.muted = false;
    void player.play().catch((error: unknown) => {
      if (error instanceof Error && error.name === "AbortError") return;
      unavailable();
    });
  }

  return <div className={styles.guide}>
    <div className={styles.heading}>
      <Image src="/icon.png" alt="" unoptimized width={46} height={46} />
      <div><small>iPhone y iPad · 10 segundos</small><h2>Añade Chat Super</h2></div>
    </div>
    {embedded && <p className={styles.note}>Abre esta página en <b>Safari</b> desde el menú de la app. Si te pide los datos, usa el mismo celular.</p>}
    {failed ? <p role="status" className={styles.note}>No se pudo reproducir el video. Sigue los pasos de abajo.</p> : <>
      <div className={styles.player}>
        <video ref={video} className={styles.video} playsInline preload="none"
          controls={started} poster="/chat-super-iphone.jpg" src="/chat-super-iphone.mp4"
          aria-label="Cómo instalar Chat Super y activar los avisos en iPhone"
          onPlay={() => { setStarted(true); setEnded(false); setPlaying(true); }}
          onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setEnded(true); }} onError={unavailable}>
          <track kind="captions" srcLang="es" label="Español" src="/chat-super-iphone.vtt" />
        </video>
        {!started && <button className={styles.cover} type="button" aria-label="Reproducir el tutorial" onClick={togglePlayback}>
          <span><Play fill="currentColor" size={24} /></span>
        </button>}
      </div>
      <button type="button" className={styles.primary} onClick={togglePlayback}>
        {playing ? <><Pause size={18} /> Pausar tutorial</> : !started
          ? <><Volume2 size={20} /> Ver tutorial con sonido</>
          : ended ? <><RotateCcw size={19} /> Repetir tutorial</>
          : <><Play size={18} /> Continuar tutorial</>}
      </button>
    </>}
    <details className={styles.instructions} open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>Ver instrucciones paso a paso</summary>
      <ol className={styles.steps}>
        <li>
          <div>En Safari, toca <b>Compartir</b>. Si no lo ves, abre el menú de la página.</div>
          <div className={styles.bar} aria-hidden="true">
            <ChevronLeft /><ChevronRight /><Pointer /><span className={styles.target}><Share /></span>
            <span className={styles.tabs}>2</span>
          </div>
        </li>
        <li>
          <div>Elige <b>Añadir a pantalla de inicio</b>. Activa «Abrir como app web» si aparece y toca <b>Añadir</b>.</div>
          <div>Si no ves la opción, baja hasta <b>Editar acciones</b> y agrégala.</div>
          <div className={styles.menu} aria-hidden="true">
            <Pointer />
            <div className={styles.target}><span>Añadir a inicio</span><PlusSquare /></div>
          </div>
        </li>
        <li>
          <div>Abre <b>Chat Super</b> desde el nuevo icono. En <b>Notificaciones</b>, activa los avisos y toca <b>Permitir</b>.</div>
          <div className={styles.home} aria-hidden="true">
            <span><Star /></span><Pointer />
            <Image src="/icon.png" alt="" unoptimized width={40} height={40} />
            <ArrowRight size={16} /><span className={styles.allow}><Bell size={16} /> Permitir</span>
          </div>
        </li>
      </ol>
    </details>
    <button type="button" className={styles.skip} onClick={close}>Continuar al chat</button>
  </div>;
}
