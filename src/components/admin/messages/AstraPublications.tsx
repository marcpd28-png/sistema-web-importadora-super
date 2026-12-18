"use client";

import { useState, useEffect } from "react";
import { Film, ExternalLink } from "lucide-react";
import type { PostStatus } from "@/lib/astra-posts";
import { peruTime } from "./AstraSources";
import s from "./AstraStudio.module.css";

const controller = "/api/admin/astra-tiktok";
type Accounts = { configured: boolean; tt1: boolean; tt2: boolean; callback: string };
type State = Accounts & { publications: PostStatus | null };
type Result = { error?: string; url?: string };

export function AstraPublications({ result }: { result?: string }) {
  const [data, setData] = useState<State>();
  const [message, setMessage] = useState(result === "revisar" ? "No se vinculó la cuenta. Comprueba el permiso video.list y elige una cuenta distinta en cada conexión." : "");
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    async function read() {
      try {
        const r = await fetch(controller, { cache: "no-store", signal: abort.signal });
        if (!r.ok) throw new Error();
        const fresh = await r.json();
        if (!abort.signal.aborted) { setData(fresh); setLost(false); }
      } catch { if (!abort.signal.aborted) setLost(true); }
    }
    void read();
    const timer = window.setInterval(() => { if (!document.hidden) void read(); }, 30_000);
    return () => { abort.abort(); clearInterval(timer); };
  }, []);
  async function action(input: object) {
    setBusy(true); setMessage("");
    try {
      const r = await fetch(controller, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
      const body: Result = await r.json();
      if (!r.ok) throw new Error(body.error || "No se pudo configurar TikTok.");
      if (body.url && new URL(body.url).origin === "https://www.tiktok.com") window.location.assign(body.url);
      else setData(prev => prev && { ...prev, configured: true });
    } catch (err) { setMessage(err instanceof Error ? err.message : "No se pudo configurar TikTok."); }
    finally { setBusy(false); }
  }
  const pub = data?.publications;
  const fb = pub?.sources.Facebook;
  return <section className={s.card}>
    <h2><Film size={18} /> Análisis de publicaciones</h2>
    <p>Astra compara las capturas con escenas de la página de Facebook. Solo ofrece productos verificados en el catálogo actual. Las publicaciones no fijan el precio ni el stock.</p>
    {lost && <p className={s.error}>No se pudo actualizar el estado de las conexiones.</p>}
    {fb && <><div className={s.stats}>
      <div><b>{fb.found}</b>Videos de Facebook</div><div><b>{fb.ready}</b>Procesados</div>
      <div><b>{fb.frames.toLocaleString("es-PE")}</b>Fotogramas</div>
    </div>
    <progress aria-label="Progreso del análisis de Facebook" className={s.progress} max={fb.found || 1} value={fb.ready} />
    {fb.failed > 0 && <p>{fb.failed} pendientes de reintento.</p>}</>}
    {pub ? <p>{pub.running ? "Análisis en curso" : "Última revisión"} · {peruTime(pub.at)}. Revisión cada 15 minutos tras finalizar.</p>
      : data && <p>Esperando el primer recorrido de Facebook.</p>}
    {pub?.error && <p className={s.error}>Revisar conexión de {pub.error}.</p>}
    <h3>Conexiones de TikTok</h3>
    <p>Con permiso de lectura, TikTok entrega portadas, títulos y descripciones de videos públicos. Las escenas interiores pueden coincidir si el mismo video está en Facebook.</p>
    {data && (["tt1", "tt2"] as const).map((slot, i) => {
      const name = "TikTok " + (i + 1);
      const info = pub?.sources[name];
      return <div className={s.refRow} key={slot}>
        <div><b>{name}</b><p>{info ? info.ready + " de " + info.found + " portadas" :
          data[slot] ? "Autorizada · esperando lectura" : "Sin autorización"}</p></div>
        <button type="button" disabled={busy || !data.configured} onClick={() => void action({ action: "start", slot })}>
          <ExternalLink size={15} /> {data[slot] ? "Reautorizar" : "Conectar"}</button>
      </div>;
    })}
    {data && !data.configured && <details>
      <summary>Configurar la aplicación de TikTok</summary>
      <p>Usa una aplicación web aprobada en <a href="https://developers.tiktok.com/apps/" target="_blank" rel="noreferrer">TikTok for Developers</a> con Login Kit y el permiso video.list. Registra esta dirección de retorno exacta.</p>
      <code>{data.callback}</code>
      <form autoComplete="off" onSubmit={e => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        void action({ action: "configure", client_key: values.get("key"), client_secret: values.get("secret") });
        e.currentTarget.reset();
      }}>
        <label>Client key de la aplicación<input name="key" autoComplete="off" minLength={5} maxLength={200} required /></label>
        <label>Client secret de la aplicación<input name="secret" type="password" autoComplete="new-password" minLength={8} maxLength={300} required /></label>
        <p>Las credenciales de la aplicación se guardan en el servidor. Las contraseñas de tus cuentas se ingresan solo en TikTok.</p>
        <button className={s.secondary} disabled={busy}>Guardar aplicación</button>
      </form>
    </details>}
    {message && <p role="alert" className={s.error}>{message}</p>}
  </section>;
}
