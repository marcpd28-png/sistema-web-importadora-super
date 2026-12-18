"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff, Volume2, X } from "lucide-react";
import styles from "./web-call.module.css";

type Invite = { id: string; video: boolean; name: string };
type RequestMessage = { id: string; text: string; role: "user"; createdAt: string; meta: { intent: string } };
type Client = {
  session: string; name: string; disabled: boolean; onOpen: (value: boolean) => void;
  onRequest: (message: RequestMessage, code: string) => void;
};
type Signal = {
  id: string; message: RequestMessage; chatCode: string; chat: string; error?: string;
  waiting?: boolean; ended?: boolean; ice?: RTCIceServer; sdp?: string; incoming: Invite[];
};

async function signal(session: string | undefined, body: Record<string, unknown>, closing = false): Promise<Signal> {
  const res = await fetch("/api/shop-assistant/call", {
    method: "POST", cache: "no-store", keepalive: closing,
    headers: { "Content-Type": "application/json", ...(session ? { "x-web-session": session } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "No se pudo conectar la llamada.");
  return data;
}

export function CustomerCalls({ session, name, disabled, onRequest, onOpen }: Client) {
  const [invite, setInvite] = useState<Invite>();
  function open(video: boolean) {
    onOpen(true);
    setInvite({ video, name, id: "" });
  }
  return <>
    <button type="button" aria-label="Videollamada con un asesor" title="Videollamada" disabled={disabled} onClick={() => open(true)}>
      <Video size={22} />
    </button>
    <button type="button" aria-label="Llamada de voz con un asesor" title="Llamada de voz" disabled={disabled} onClick={() => open(false)}>
      <Phone size={20} />
    </button>
    {invite && <CallPanel invite={invite} session={session} onRequest={onRequest}
      close={() => { setInvite(undefined); onOpen(false); }} />}
  </>;
}

export function AdvisorCalls({ onAnswer }: { onAnswer: (chat: string) => void }) {
  const [pending, setPending] = useState<Invite[]>([]);
  const [invite, setInvite] = useState<Invite>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (invite) return;
    let stopped = false;
    let timer: number;
    async function refresh() {
      try {
        const data = await signal(undefined, { action: "inbox" });
        if (!stopped) setPending(old => old.length || data.incoming.length ? data.incoming : old);
      } catch { /* Retry when the network returns. */ }
      if (!stopped) timer = window.setTimeout(refresh, 2500);
    }
    void refresh();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [invite]);

  const first = pending[0];
  if (invite) return <CallPanel invite={invite} onAnswer={onAnswer} close={() => setInvite(undefined)} />;
  if (!first) return null;
  return <aside className={styles.incoming} aria-label="Llamada entrante">
    <div role="alert">
      <b>{first.video ? "Videollamada entrante" : "Llamada de voz entrante"}</b>
      <span>{first.name}</span>
      {error && <small>{error}</small>}
    </div>
    <button type="button" className={styles.reject} aria-label="Rechazar llamada" title="Rechazar llamada" onClick={async () => {
      try {
        await signal(undefined, { action: "reject", id: first.id });
        setPending(list => list.filter(item => item.id !== first.id));
        setError("");
      } catch { setError("No se pudo rechazar la llamada."); }
    }}><PhoneOff size={22} /></button>
    <button type="button" className={styles.accept} aria-label="Atender llamada" title="Atender y tomar el chat" onClick={() => {
      setPending([]); setError(""); setInvite(first);
    }}>{first.video ? <Video size={22} /> : <Phone size={22} />}</button>
  </aside>;
}

async function gather(peer: RTCPeerConnection, caller: boolean) {
  const description = caller ? await peer.createOffer() : await peer.createAnswer();
  await peer.setLocalDescription(description);
  if (peer.iceGatheringState !== "complete") {
    await new Promise<void>(resolve => {
      const finish = () => { clearTimeout(timeout); peer.onicegatheringstatechange = null; resolve(); };
      const timeout = setTimeout(finish, 7500);
      peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === "complete") finish(); };
    });
  }
  const sdp = peer.localDescription?.sdp;
  if (!sdp?.includes("a=candidate:")) throw new Error("No se pudo conectar desde esta red. Prueba con Wi-Fi o datos móviles.");
  return sdp;
}

type Panel = {
  invite: Invite; session?: string; close: () => void;
  onRequest?: Client["onRequest"]; onAnswer?: (chat: string) => void;
};

function CallPanel({ invite, session, close, onRequest, onAnswer }: Panel) {
  const { video, name } = invite;
  const [confirmed, setConfirmed] = useState(!session);
  const [status, setStatus] = useState("Preparando llamada…");
  const [done, setDone] = useState(false);
  const [muted, setMuted] = useState(false);
  const [camera, setCamera] = useState(video);
  const [needsPlay, setNeedsPlay] = useState(false);
  const [seconds, setSeconds] = useState<number>();
  const dialog = useRef<HTMLDialogElement>(null);
  const local = useRef<HTMLVideoElement>(null);
  const remote = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [callbacks] = useState(() => ({ onRequest, onAnswer }));
  const title = video ? "Videollamada" : "Llamada de voz";

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    if (!confirmed) return;
    let stopped = false;
    let id = "";
    let peer: RTCPeerConnection | undefined;
    let timer: number;
    let clock: number;
    let connected = 0;
    let accepted = 0;
    let tab = "";
    let lastSuccess = Date.now();
    const other = remote.current!;
    document.querySelectorAll<HTMLAudioElement>("audio").forEach(audio => audio.pause());
    const self = local.current;
    const end = (message?: string) => {
      if (stopped) return;
      stopped = true;
      window.clearTimeout(timer);
      window.clearInterval(clock);
      stream.current?.getTracks().forEach(t => t.stop());
      stream.current = null;
      peer?.close();
      if (self) self.srcObject = null;
      other.srcObject = null;
      if (id) void signal(session, { action: "end", id, tab }, true).catch(() => {});
      if (message) { setDone(true); setStatus(message); }
    };
    const leave = () => end("Llamada finalizada");
    const fail = (reason: unknown) => {
      const devices = video ? "la cámara y el micrófono" : "el micrófono";
      end(reason instanceof DOMException && reason.name === "NotAllowedError" ? "Permite el acceso a " + devices + " para llamar." :
        reason instanceof DOMException ? "Revisa " + devices + " y vuelve a intentarlo." :
        reason instanceof Error && !(reason instanceof TypeError) ? reason.message : "No se pudo conectar. Intenta de nuevo.");
    };
    function createPeer(ice?: RTCIceServer) {
      const pc = new RTCPeerConnection(ice ? { iceServers: [ice], iceTransportPolicy: "relay" } : {});
      peer = pc;
      pc.ontrack = event => {
        if (stopped) return;
        if (other.srcObject === event.streams[0]) return;
        other.srcObject = event.streams[0];
        void other.play().catch(() => { if (!stopped && other.paused) setNeedsPlay(true); });
      };
      pc.onconnectionstatechange = () => {
        if (stopped) return;
        if (pc.connectionState === "failed") end("Se perdió la conexión. Vuelve a llamar.");
        if (pc.connectionState === "connected" && !connected) {
          connected = Date.now();
          setSeconds(0);
          clock = window.setInterval(() => setSeconds(Math.floor((Date.now() - connected) / 1000)), 1000);
        }
      };
      stream.current!.getTracks().forEach(t => pc.addTrack(t, stream.current!));
      return pc;
    }
    let localSdp: string | undefined;
    async function sync() {
      if (stopped) return;
      try {
        const res = await signal(session, { action: "sync", id, tab, ready: !!peer, sdp: localSdp });
        if (stopped) return;
        lastSuccess = Date.now();
        localSdp = undefined;
        if (res.ended) return end(accepted ? "Llamada finalizada" : "No hubo respuesta. Tu solicitud quedó en el chat.");
        if (!res.waiting) {
          if (!accepted) { accepted = Date.now(); setStatus("Conectando…"); }
          if (!connected && Date.now() - accepted > 30000) return end("No se pudo conectar. Vuelve a llamar.");
          if (session && !peer) localSdp = await gather(createPeer(res.ice), true);
          if (peer && res.sdp && !peer.remoteDescription && !stopped) {
            await peer.setRemoteDescription({ type: session ? "answer" : "offer", sdp: res.sdp });
            if (!session && !stopped) localSdp = await gather(peer, false);
          }
        }
      } catch (cause) {
        if (!(cause instanceof TypeError || (cause instanceof DOMException && cause.name === "TimeoutError"))
          || Date.now() - lastSuccess > 15000) return fail(cause);
      }
      if (!stopped) timer = window.setTimeout(sync, localSdp ? 0 : connected ? 2200 : 950);
    }
    async function begin() {
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
        return end("Abre la tienda en un navegador compatible con llamadas por HTTPS.");
      }
      tab = crypto.randomUUID();
      setStatus(video ? "Esperando cámara y micrófono…" : "Esperando micrófono…");
      const media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true },
        video: video ? { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } : false });
      if (stopped) { media.getTracks().forEach(t => t.stop()); return; }
      stream.current = media;
      media.getTracks().forEach(t => { t.onended = () => end("Se desconectó un dispositivo. Vuelve a llamar."); });
      if (self) self.srcObject = media;
      setStatus(session ? "Llamando a un asesor…" : "Conectando…");
      const result = await signal(session, session ? { action: "start", video } : { action: "accept", id: invite.id, tab });
      if (result.ended) return leave();
      id = session ? result.id : invite.id;
      if (stopped) { void signal(session, { action: "end", id, tab }, true).catch(() => {}); return; }
      if (session) callbacks.onRequest?.(result.message, result.chatCode);
      else {
        callbacks.onAnswer?.(result.chat);
        createPeer(result.ice);
      }
      void sync();
    }
    // Defer until the effect is committed so a development remount cannot dial twice.
    timer = window.setTimeout(() => void begin().catch(fail), 0);
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); end(); };
  }, [confirmed, session, video, invite.id, callbacks]);

  const playing = video && !done && seconds !== undefined;
  const duration = seconds === undefined ? "" : Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  return <dialog ref={dialog} className={styles.panel} aria-label={title} onCancel={close}>
    <video ref={remote} className={styles.remote} hidden={!playing} playsInline autoPlay onPlaying={() => setNeedsPlay(false)} />
    <div className={styles.details}>
      <small>{title}</small>
      <strong>{name}</strong>
      <span role="status">{!confirmed ? "¿Quieres llamar a un asesor?" : done || !duration ? status : duration}</span>
    </div>
    {!playing && <div className={styles.symbol}>{video ? <Video size={44} /> : <Phone size={40} />}</div>}
    {video && confirmed && !done && <video ref={local} className={styles.local} hidden={!camera} autoPlay muted playsInline />}
    <div className={styles.actions}>
      {!confirmed ? <>
        <button type="button" aria-label="Cancelar" onClick={close}><X /></button>
        <button type="button" className={styles.accept} onClick={() => setConfirmed(true)}>{video ? <Video /> : <Phone />} Llamar</button>
      </> : done ? <button type="button" onClick={close}>Volver al chat</button> : <>
        {needsPlay && <button type="button" aria-label="Activar sonido" onClick={() => void remote.current?.play().catch(() => {})}><Volume2 /></button>}
        <button type="button" aria-label={muted ? "Activar micrófono" : "Silenciar micrófono"} aria-pressed={muted} onClick={() => {
          if (!stream.current) return;
          stream.current.getAudioTracks().forEach(track => { track.enabled = muted; }); setMuted(!muted);
        }}>{muted ? <MicOff /> : <Mic />}</button>
        {video && <button type="button" aria-label={camera ? "Apagar cámara" : "Encender cámara"} aria-pressed={!camera} onClick={() => {
          if (!stream.current) return;
          stream.current.getVideoTracks().forEach(track => { track.enabled = !camera; }); setCamera(!camera);
        }}>{camera ? <Video /> : <VideoOff />}</button>}
        <button type="button" aria-label="Colgar" className={styles.reject} onClick={close}><PhoneOff /></button>
      </>}
    </div>
  </dialog>;
}
