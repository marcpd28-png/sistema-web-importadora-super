"use client";

import { useState, useEffect } from "react";
import { Film } from "lucide-react";
import { tiktokSources } from "@/lib/astra-video-sources";
import type { PostStatus } from "@/lib/astra-posts";
import { peruTime } from "./AstraSources";
import s from "./AstraStudio.module.css";

const controller = "/api/admin/astra-tiktok";
type State = { tt1: boolean; tt2: boolean; publications: PostStatus | null };

export function AstraPublications({ counts }: { counts?: Record<string, number> }) {
  const [data, setData] = useState<State>();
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
  const pub = data?.publications;
  const fb = pub?.sources.Facebook;
  return <section className={s.card}>
    <h2><Film size={18} /> Capturas de videos</h2>
    <p>En WhatsApp y Messenger, Astra busca escenas de anuncios solo si detecta una captura de video. Verifica el producto, la foto, el precio y el stock con el catálogo antes de sugerir una respuesta. Tú decides si la envías.</p>
    {lost && <p className={s.error}>No se pudo actualizar el estado de los videos.</p>}
    {fb && <><div className={s.stats}>
      <div><b>{fb.found}</b>Videos de Facebook</div><div><b>{fb.ready}</b>Procesados</div>
      <div><b>{fb.frames.toLocaleString("es-PE")}</b>Fotogramas</div>
    </div>
    <progress aria-label="Progreso del análisis de Facebook" className={s.progress} max={fb.found || 1} value={fb.ready} />
    {fb.failed > 0 && <p>{fb.failed} pendientes de reintento.</p>}</>}
    {pub ? <p>{pub.running ? "Análisis en curso" : "Última revisión"} · {peruTime(pub.at)}. Revisión cada 15 minutos tras finalizar.</p>
      : data && <p>Esperando el primer recorrido de Facebook.</p>}
    {pub?.error && <p className={s.error}>Revisar conexión de {pub.error}.</p>}
    <h3>Referencias de TikTok</h3>
    {data && !data.tt1 && !data.tt2 && <p>Sin cuentas vinculadas. Astra puede reconocer el nombre visible en la captura y comparar escenas que también están en Facebook. Los videos exclusivos de TikTok requieren material de la tienda.</p>}
    {tiktokSources.map(name => {
      const count = counts?.[name];
      return <div className={s.refRow} key={name}>
        <div><b>{name}</b><p>{count === undefined ? "Sin recuento" : count === 1 ? "1 referencia guardada" : count + " referencias guardadas"}</p></div>
      </div>;
    })}
    <p>Para guardar una escena propia, elige el video abajo, captura un fotograma y selecciona su origen y el código del producto.</p>
  </section>;
}
