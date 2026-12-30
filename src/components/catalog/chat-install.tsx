"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import {
  ArrowRight, Bell, ChevronLeft, ChevronRight, Download, EllipsisVertical,
  House, LockKeyhole, PlusSquare, Share, Star,
} from "lucide-react";
import styles from "./chat-install.module.css";
import workspace from "./assistant-workspace.module.css";

export type MobileBrowser = "apple" | "android";
type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function mobileBrowser(): MobileBrowser | null {
  if (typeof window === "undefined" || window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone) return null;
  if (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "apple";
  return /Android/i.test(navigator.userAgent) ? "android" : null;
}

export function useChatInstall() {
  const [offer, setOffer] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [guideFor, setGuideFor] = useState<string | null>(null);
  useEffect(() => {
    if (mobileBrowser() !== "android") return;
    const ready = (event: Event) => {
      event.preventDefault();
      setOffer(event as InstallEvent);
    };
    const done = () => {
      setInstalled(true);
      setOffer(null);
      setGuideFor(null);
    };
    window.addEventListener("beforeinstallprompt", ready);
    window.addEventListener("appinstalled", done);
    return () => {
      window.removeEventListener("beforeinstallprompt", ready);
      window.removeEventListener("appinstalled", done);
    };
  }, []);

  async function install() {
    if (!offer) return;
    setOffer(null);
    await offer.prompt();
    return (await offer.userChoice).outcome;
  }

  return { platform: installed ? null : mobileBrowser(), guideFor, open: setGuideFor,
    close: () => setGuideFor(null), install: offer ? install : null };
}

export function InstallChoice({ platform }: { platform: MobileBrowser }) {
  return <label className={workspace.joinAlerts}>
    <input type="checkbox" name="installChat" defaultChecked />
    <span>Añadir Chat Super a mi pantalla de inicio
      <small>{platform === "apple"
        ? "Al entrar verás cómo añadir el icono y recibir avisos de mensajes y llamadas."
        : "Te mostraremos cómo guardar el acceso directo al entrar."}</small>
    </span>
  </label>;
}

function Pointer() {
  return <svg viewBox="0 0 42 20" width="42" height="20" className={styles.pointer}>
    <path d="M3 15 Q14 4 35 10 M27 2 L37 10 L26 17" fill="none" stroke="currentColor"
      strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

function BrowserBar({ apple }: { apple: boolean }) {
  return <div className={styles.bar} aria-hidden="true">
    {apple ? <>
      <ChevronLeft /><ChevronRight /><Pointer /><span className={styles.target}><Share /></span>
      <span className={styles.tabs}>2</span>
    </> : <>
      <House /><span className={styles.url}><LockKeyhole size={14} /> Chat Super</span>
      <Pointer /><span className={styles.target}><EllipsisVertical /></span>
    </>}
  </div>;
}

function MenuRow({ apple }: { apple: boolean }) {
  return <div className={styles.menu} aria-hidden="true">
    <Pointer />
    <div className={styles.target}>
      {apple ? <><span>Añadir a inicio</span><PlusSquare /></> : <><Download /><span>Instalar aplicación</span></>}
    </div>
  </div>;
}

export function ChatInstallGuide({ platform, install, close }: {
  platform: MobileBrowser;
  install: ReturnType<typeof useChatInstall>["install"];
  close: () => void;
}) {
  const apple = platform === "apple";
  const [feedback, setFeedback] = useState("");
  const [pending, setPending] = useState(false);
  const embedded = /Instagram|FBAN|FBAV|Messenger|TikTok|; wv\)/i.test(navigator.userAgent);
  const browser = apple ? "Safari" : "Chrome";

  async function confirm() {
    if (!install || pending) return;
    setPending(true);
    try {
      const result = await install();
      if (result === "accepted") close();
      else setFeedback("Puedes seguir en el chat y añadir el icono más tarde.");
    } catch {
      setFeedback("Usa el menú de Chrome y sigue los pasos de arriba.");
    } finally { setPending(false); }
  }

  return <div className={styles.guide}>
    <div className={styles.heading}>
      <Image src="/icon.png" alt="" unoptimized width={46} height={46} />
      <div><small>{apple ? "iPhone y iPad" : "Android"}</small><h2>Añade Chat Super</h2></div>
    </div>
    <p>{apple ? "Abre el chat desde su icono para recibir avisos aunque cierres la página."
      : install ? "Toca «Instalar Chat Super» abajo o sigue estos pasos desde el menú de Chrome."
      : "Vuelve a esta conversación con un toque desde tu pantalla de inicio."}</p>
    {embedded && <p className={styles.note}>Abre esta página en <b>{browser}</b> desde el menú de la app. Si te pide los datos, usa el mismo celular.</p>}
    <ol className={styles.steps}>
      <li>
        <div>{apple ? <>En Safari, toca <b>Compartir</b>. Si no lo ves, abre el menú de la página.</>
          : <>Abre el menú de <b>Chrome</b> con los tres puntos de arriba a la derecha.</>}</div>
        <BrowserBar apple={apple} />
      </li>
      <li>
        <div>{apple ? <>Elige <b>Añadir a pantalla de inicio</b>. Activa «Abrir como app web» si aparece y toca <b>Añadir</b>.</>
          : <>Elige <b>Instalar</b> o <b>Añadir a pantalla de inicio</b> y confirma.</>}</div>
        <MenuRow apple={apple} />
      </li>
      <li>
        <div>Abre <b>Chat Super</b> desde el nuevo icono. {apple
          ? <>En <b>Notificaciones</b>, activa los avisos y toca <b>Permitir</b>.</>
          : <>Si el teléfono pide permiso para los avisos, toca <b>Permitir</b>.</>}</div>
        <div className={styles.home} aria-hidden="true">
          <span><Star /></span><Pointer />
          <Image src="/icon.png" alt="" unoptimized width={40} height={40} />
          <ArrowRight size={16} /><span className={styles.allow}><Bell size={16} /> Permitir</span>
        </div>
      </li>
    </ol>
    {feedback && <p role="status">{feedback}</p>}
    {install && !apple && <button type="button" className={styles.primary} onClick={() => void confirm()} disabled={pending}>
      <Download size={19} /> Instalar Chat Super
    </button>}
    <button type="button" className={install && !apple ? styles.skip : styles.primary} onClick={close}>
      Continuar al chat
    </button>
  </div>;
}
