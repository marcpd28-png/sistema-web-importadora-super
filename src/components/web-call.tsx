"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff, Volume2, X } from "lucide-react";
import styles from "./web-call.module.css";
import { prepareRingtone, ringPhone } from "./call-ringtone";

type Invite = { id: string; video: boolean; name: string };
type RequestMessage = { id: string; text: string; role: "user"; createdAt: string; meta: { intent: string } };
type Client = {
  session: string; name: string; disabled: boolean; onOpen: (value: boolean) => void;
  onRequest: (message: RequestMessage, code: string) => void;
};
type Signal = {
  id: string; message: RequestMessage; chatCode: string; chat: string; error?: string;
  waiting?: boolean; ended?: boolean; declined?: boolean; ice?: RTCIceServer; sdp?: string; incoming: Invite[];
};
type AudioOutputElement = HTMLMediaElement & { setSinkId?: (sinkId: string) => Promise<void> };
type AudioOutputDevices = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };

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

export function AdvisorDial({ chat, name, disabled }: { chat: string; name: string; disabled: boolean }) {
  const [invite, setInvite] = useState<Invite>();
  return <div className={"chat-header-actions " + styles.dial}>
    <button type="button" className="icon-btn" disabled={disabled} aria-label="Videollamada con el cliente"
      title={disabled ? "Toma el chat para llamar" : "Videollamada con el cliente"}
      onClick={() => setInvite({ video: true, name, id: "" })}><Video size={21} /></button>
    <button type="button" className="icon-btn" disabled={disabled} aria-label="Llamada de voz al cliente"
      title={disabled ? "Toma el chat para llamar" : "Llamada de voz al cliente"}
      onClick={() => setInvite({ video: false, name, id: "" })}><Phone size={19} /></button>
    {invite && !disabled && <CallPanel invite={invite} chat={chat} close={() => setInvite(undefined)} />}
  </div>;
}

export function CustomerIncomingCall({ session, incoming }: { session: string; incoming?: Invite }) {
  useEffect(() => {
    window.addEventListener("click", prepareRingtone, { once: true });
    window.addEventListener("keydown", prepareRingtone, { once: true });
    return () => {
      window.removeEventListener("click", prepareRingtone);
      window.removeEventListener("keydown", prepareRingtone);
    };
  }, []);
  const [answering, setAnswering] = useState<Invite>();
  const [dismissed, setDismissed] = useState("");
  if (answering) return <CallPanel session={session} invite={answering} close={() => {
    setDismissed(answering.id);
    setAnswering(undefined);
  }} />;
  if (!incoming || incoming.id === dismissed) return null;
  return <RingDialog key={incoming.id} invite={incoming} answer={() => setAnswering(incoming)} reject={() => {
    setDismissed(incoming.id);
    void signal(session, { action: "reject", id: incoming.id }).catch(() => {});
  }} />;
}

function RingDialog({ invite, answer, reject }: { invite: Invite; answer: () => void; reject: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const stop = ringPhone();
    return () => {
      stop();
      void navigator.serviceWorker?.getRegistration("/asistente").then(async worker => {
        const notices = await worker?.getNotifications({ tag: "super-incoming-call" });
        notices?.forEach(notice => { if (notice.data?.id === invite.id) notice.close(); });
      }).catch(() => {});
    };
  }, [invite.id]);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const title = invite.video ? "Videollamada entrante" : "Llamada de voz entrante";
  return <dialog ref={dialog} className={styles.panel} aria-label={title} onCancel={reject}>
    <div className={styles.details}>
      <small>{title}</small>
      <strong>{invite.name}</strong>
      <span role="alert">Te llama un asesor de la tienda</span>
      <small>{invite.video ? "Al aceptar usarás la cámara y el micrófono." : "Al aceptar usarás el micrófono."}</small>
    </div>
    <div className={styles.symbol}>{invite.video ? <Video size={44} /> : <Phone size={40} />}</div>
    <div className={styles.actions}>
      <button type="button" className={styles.reject} onClick={reject}><PhoneOff size={20} /> Rechazar</button>
      <button type="button" className={styles.accept} onClick={answer}>
        {invite.video ? <Video size={20} /> : <Phone size={20} />} Aceptar
      </button>
    </div>
  </dialog>;
}

export function AdvisorCalls({ onAnswer }: { onAnswer: (chat: string) => void }) {
  const [pending, setPending] = useState<Invite[]>([]);
  const [invite, setInvite] = useState<Invite>();
  const [error, setError] = useState("");
  const ringing = invite ? undefined : pending[0]?.id;
  useEffect(() => {
    window.addEventListener("click", prepareRingtone, { once: true });
    window.addEventListener("keydown", prepareRingtone, { once: true });
    return () => {
      window.removeEventListener("click", prepareRingtone);
      window.removeEventListener("keydown", prepareRingtone);
    };
  }, []);
  useEffect(() => { if (ringing) return ringPhone(); }, [ringing]);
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
    <button type="button" className={styles.accept} aria-label="Tomar chat y atender llamada" title="Tomar chat y atender llamada" onClick={() => {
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
  invite: Invite; session?: string; chat?: string; close: () => void;
  onRequest?: Client["onRequest"]; onAnswer?: (chat: string) => void;
};

function CallPanel({ invite, session, chat, close, onRequest, onAnswer }: Panel) {
  const { video, name } = invite;
  const [confirmed, setConfirmed] = useState(Boolean(invite.id));
  const [status, setStatus] = useState("Preparando llamada…");
  const [done, setDone] = useState(false);
  const [muted, setMuted] = useState(false);
  const [camera, setCamera] = useState(video);
  const [needsPlay, setNeedsPlay] = useState(false);
  const [audioOutput, setAudioOutput] = useState("");
  const [audioStatus, setAudioStatus] = useState("");
  const [seconds, setSeconds] = useState<number>();
  const dialog = useRef<HTMLDialogElement>(null);
  const local = useRef<HTMLVideoElement>(null);
  const remote = useRef<HTMLVideoElement>(null);
  const remoteAudio = useRef<HTMLAudioElement>(null);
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
    let requestingDevices = false;
    let peer: RTCPeerConnection | undefined;
    let timer: number;
    let clock: number;
    let connected = 0;
    let accepted = 0;
    let tab = "";
    let lastSuccess = Date.now();
    const other = video ? remote.current! : remoteAudio.current!;
    const remoteTracks = new MediaStream();
    let stopRingback: (() => void) | undefined;
    function stopRinging() {
      stopRingback?.();
      stopRingback = undefined;
    }
    document.querySelectorAll<HTMLAudioElement>("audio").forEach(audio => {
      if (audio !== other) audio.pause();
    });
    const self = local.current;
    const end = (message?: string) => {
      if (stopped) return;
      stopped = true;
      stopRinging();
      window.clearTimeout(timer);
      window.clearInterval(clock);
      stream.current?.getTracks().forEach(t => t.stop());
      stream.current = null;
      peer?.close();
      if (self) self.srcObject = null;
      other.srcObject = null;
      if (requestingDevices && session && invite.id) {
        void signal(session, { action: "reject", id: invite.id }, true).catch(() => {});
      }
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
        if (!event.streams.length && !remoteTracks.getTrackById(event.track.id)) remoteTracks.addTrack(event.track);
        const incoming = event.streams[0] ?? remoteTracks;
        if (other.srcObject !== incoming) other.srcObject = incoming;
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
        if (res.declined) return end("El cliente no aceptó la llamada.");
        if (res.ended) return end(accepted || invite.id ? "Llamada finalizada" : "No hubo respuesta. La solicitud quedó en el chat.");
        if (!res.waiting) {
          if (!accepted) {
            stopRinging();
            accepted = Date.now();
            setStatus("Conectando…");
          }
          if (!connected && Date.now() - accepted > 30000) return end("No se pudo conectar. Vuelve a llamar.");
          // The customer is always the SDP offerer, regardless of who dialed.
          if (!peer) {
            const connection = createPeer(res.ice);
            if (session) localSdp = await gather(connection, true);
          }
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
      requestingDevices = true;
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === "undefined") {
        return end("Abre la tienda en un navegador compatible con llamadas por HTTPS.");
      }
      tab = crypto.randomUUID();
      setStatus(video ? "Esperando cámara y micrófono…" : "Esperando micrófono…");
      const media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true },
        video: video ? { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } : false });
      if (stopped) { media.getTracks().forEach(t => t.stop()); return; }
      requestingDevices = false;
      stream.current = media;
      media.getTracks().forEach(t => { t.onended = () => end("Se desconectó un dispositivo. Vuelve a llamar."); });
      if (self) self.srcObject = media;
      setStatus(invite.id ? "Conectando…" : chat ? "Llamando al cliente…" : "Llamando a un asesor…");
      const result = await signal(session, invite.id ? { action: "accept", id: invite.id, tab }
        : chat ? { action: "dial", chat, video, tab } : { action: "start", video });
      if (result.ended) return leave();
      id = invite.id || result.id;
      if (stopped) { void signal(session, { action: "end", id, tab }, true).catch(() => {}); return; }
      if (!invite.id) stopRingback = ringPhone();
      if (session && !invite.id) callbacks.onRequest?.(result.message, result.chatCode);
      if (!session && invite.id) {
        callbacks.onAnswer?.(result.chat);
        createPeer(result.ice);
      }
      void sync();
    }
    // Defer until the effect is committed so a development remount cannot dial twice.
    timer = window.setTimeout(() => void begin().catch(fail), 0);
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); end(); };
  }, [confirmed, session, video, invite.id, chat, callbacks]);

  const playing = video && !done && seconds !== undefined;
  const duration = seconds === undefined ? "" : Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  async function toggleSpeaker() {
    const output = (video ? remote.current : remoteAudio.current) as AudioOutputElement | null;
    if (!output?.setSinkId) {
      setAudioStatus("Selecciona el altavoz desde los controles de audio de tu dispositivo.");
      return;
    }
    try {
      const devices = navigator.mediaDevices as AudioOutputDevices;
      if (audioOutput) {
        await output.setSinkId("");
        setAudioOutput("");
        setAudioStatus("Salida de audio del sistema.");
      } else {
        const selected = devices.selectAudioOutput ? await devices.selectAudioOutput() :
          (await devices.enumerateDevices()).find(item => item.kind === "audiooutput" && item.deviceId !== "default" &&
            /^(?:altavoces?|altoparlantes?|parlantes?|speaker(?:s|phone)?\b)/i.test(item.label) &&
            !/(headphone|headset|auricular|earpiece)/i.test(item.label));
        if (!selected) {
          setAudioStatus("El navegador no ofrece un altavoz seleccionable. Elígelo en los controles de audio del dispositivo.");
          return;
        }
        await output.setSinkId(selected.deviceId);
        setAudioOutput(selected.label || "Salida elegida");
        setAudioStatus(selected.label || "Salida de audio seleccionada.");
      }
    } catch { setAudioStatus("No se pudo cambiar la salida. Revisa los permisos o los controles del dispositivo."); }
  }
  return <dialog ref={dialog} className={styles.panel} aria-label={title} onCancel={close}>
    {video ? <video ref={remote} className={styles.remote} data-show={playing} playsInline autoPlay onPlaying={() => setNeedsPlay(false)} /> :
      <audio ref={remoteAudio} autoPlay onPlaying={() => setNeedsPlay(false)} />}
    <div className={styles.details}>
      <small>{title}</small>
      <strong>{name}</strong>
      <span role="status">{!confirmed ? (chat ? "El cliente podrá responder en el chat o desde el aviso si lo activó." : "¿Quieres llamar a un asesor?")
        : done || !duration ? status : duration}</span>
      {audioStatus && !done && <small role="status">{audioStatus}</small>}
    </div>
    {!playing && <div className={styles.symbol}>{video ? <Video size={44} /> : <Phone size={40} />}</div>}
    {video && confirmed && !done && <video ref={local} className={styles.local} hidden={!camera} autoPlay muted playsInline />}
    <div className={styles.actions}>
      {!confirmed ? <>
        <button type="button" aria-label="Cancelar" onClick={close}><X /></button>
        <button type="button" className={styles.accept} onClick={() => { prepareRingtone(); setConfirmed(true); }}>{video ? <Video /> : <Phone />} Llamar</button>
      </> : done ? <button type="button" onClick={close}>Volver al chat</button> : <>
        <button type="button" aria-label={audioOutput ? "Volver al audio del sistema" : "Seleccionar altavoz"} aria-pressed={Boolean(audioOutput)}
          onClick={() => void toggleSpeaker()}><Volume2 />{audioOutput ? "Restablecer audio" : "Altavoz"}</button>
        {needsPlay && <button type="button" aria-label="Activar sonido de la llamada" onClick={() => {
          void (video ? remote.current : remoteAudio.current)?.play().catch(() => setAudioStatus("Revisa la salida de audio de tu dispositivo."));
        }}><Volume2 /></button>}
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
