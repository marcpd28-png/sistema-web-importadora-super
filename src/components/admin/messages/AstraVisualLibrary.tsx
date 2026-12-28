"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Check, Eye, Images, Plus, Search, Trash2 } from "lucide-react";
import { channelNames, type AstraChannel, type Evidence } from "@/lib/astra-policy";
import { visualSources } from "@/lib/astra-video-sources";
import { AstraPublications } from "./AstraPublications";
import { AstraEvidence } from "./AstraEvidence";
import s from "./AstraStudio.module.css";

type Product = { id: string; code: string; name: string; stockUnits: number; isVisible: boolean; localImageUrl: string | null };
type Reference = { code: string; file: string; origin: string; reviewedAt: string };
type Library = { videoCounts: Record<string, number>; total: number; count: number; products: number; rows: Reference[] };
type Preview = { text: string; evidence: Evidence };
const api = "/api/admin/astra-referencias";

async function request<T>(data: object): Promise<T> {
  const r = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data), cache: "no-store" });
  const result = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(result.error || "No se pudo completar la operación. Intenta con una imagen más pequeña.");
  return result;
}

function still(source: HTMLVideoElement | HTMLImageElement) {
  const [w, h] = source instanceof HTMLVideoElement ? [source.videoWidth, source.videoHeight] : [source.naturalWidth, source.naturalHeight];
  if (!w || !h) throw new Error("Espera a que se cargue el archivo.");
  const scale = Math.min(1, 1280 / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo leer la imagen.");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", .88);
}

export function AstraVisualLibrary({ channel }: { channel: AstraChannel }) {
  const video = useRef<HTMLVideoElement>(null);
  const [clip, setClip] = useState("");
  const [question, setQuestion] = useState("");
  const [photo, setPhoto] = useState("");
  const [code, setCode] = useState("");
  const [product, setProduct] = useState<Product>();
  const [terms, setTerms] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [price,setPrice] = useState("");
  const [minimum, setMinimum] = useState("1");
  const [origin, setOrigin] = useState("Foto propia");
  const [busy, setBusy] = useState("");
  const [warning, setWarning] = useState("");
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState<(Preview & { channel: AstraChannel })>();
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState({ filter: "", page: 0 });
  const [library, setLibrary] = useState<Library>();
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip); }, [clip]);
  useEffect(() => {
    let active = true;
    request<Library>({ action: "list", ...query }).then(result => {
      if (active) setLibrary(result);
    }).catch(() => { if (active) setWarning("No se pudo leer la biblioteca."); });
    return () => { active = false; };
  }, [query]);

  async function run(label: string, fn: () => Promise<void>) {
    setNotice(""); setWarning(""); setBusy(label);
    try { await fn(); }
    catch (e) { setWarning(e instanceof Error ? e.message : "No se pudo leer el archivo."); }
    finally { setBusy(""); }
  }
  function load(file: File) {
    void run("Abriendo archivo…", async () => {
      setOrigin(file.type.startsWith("video/") ? "TikTok" : "Foto propia");
      setClip(""); setPhoto(""); setQuestion(""); setPreview(undefined); setProduct(undefined); setCode(""); setTerms("");
      setSourceUrl(""); setStart(""); setEnd(""); setPrice(""); setMinimum("1");
      if (file.type.startsWith("video/")) { setClip(URL.createObjectURL(file)); return; }
      if (!/^image\/(jpeg|webp|png)$/.test(file.type) || file.size > 16 * 1024 * 1024) throw new Error("Usa JPG, PNG o WebP de hasta 16 MB.");
      const img = new Image();
      img.src = URL.createObjectURL(file);
      try { await img.decode(); setPhoto(still(img)); }
      finally { URL.revokeObjectURL(img.src); }
    });
  }
  function capture() {
    const v = video.current;
    if (!v) return;
    void run("Capturando…", async () => {
      v.pause();
      if (v.seeking || v.readyState < 2) throw new Error("Espera a que termine de cargar la escena.");
      setPreview(undefined); setProduct(undefined); setPhoto(still(v));
    });
  }
  function save(p: Product) {
    void run("Guardando referencia…", async () => {
      await request({ action: "attach", code: p.code, id: p.id, verified: true, origin, image: photo,
        sourceUrl: sourceUrl.trim() || undefined,
        offer: sourceUrl && (start || end || price) ? { start, end, price: price ? Number(price) : undefined, minUnits: Number(minimum) } : undefined,
        terms: terms.split(",").map(t => t.trim()).filter(Boolean) });
      setPhoto(""); setPreview(undefined); setFilter(""); setQuery({ filter: "", page: 0 });
      setNotice("Referencia vinculada a " + p.code + " en la biblioteca compartida.");
    });
  }
  function detach(ref: Reference) {
    if (!window.confirm("¿Quitar esta referencia de " + ref.code + " de la biblioteca compartida? Se conserva la ficha del catálogo.")) return;
    void run("Quitando referencia…", async () => {
      await request({ action: "detach", file: ref.file, reviewedAt: ref.reviewedAt });
      setQuery({ ...query, page: 0 }); setNotice("Referencia retirada.");
    });
  }
  return <fieldset className={s.grid} disabled={!!busy}>
    <div className={s.stack}>
      <AstraPublications counts={library?.videoCounts} />
      <section className={s.card}>
        <h2><Camera size={18} /> Fotos y capturas de anuncios</h2>
        <p>Para reconocer un producto desde distintos ángulos, vincula dos o más fotos propias al mismo código. Prueba con otra toma, en un fondo diferente. Usa solo material propio y sin datos de clientes.</p>
        <label>Foto, captura o video de tu dispositivo
          <input type="file" accept="image/jpeg,image/webp,image/png,video/*" onChange={e => {
            const file = e.target.files?.[0]; if (file) load(file); e.target.value = "";
          }} />
        </label>
        {clip && <>
          <video ref={video} src={clip} controls playsInline muted className={s.visual}
            onError={() => setWarning("Tu navegador no puede leer este video. Prueba con una captura.")} />
          <p>Busca una escena con un producto claro. El video permanece en tu dispositivo. Solo se usa la captura que decidas probar o guardar.</p>
          <button type="button" className={s.secondary} onClick={capture}><Camera size={16} /> Capturar este fotograma</button>
        </>}
        {photo && <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo} alt="Imagen seleccionada" className={s.visual} />
          {channel !== "WEB" ? <><label>Consulta del cliente (opcional)<input maxLength={600} value={question}
            placeholder="¿Cuánto me sale por 6 unidades?" onChange={e => { setQuestion(e.target.value); setPreview(undefined); }} /></label>
          <button type="button" className={s.secondary} onClick={() => void run("Comparando con el catálogo…", async () => {
            setPreview(undefined); setPreview({ ...await request<Preview>({ action: "test", channel, image: photo, question }), channel });
          })}><Eye size={16} /> Probar en {channelNames[channel]}</button>
          <p>Usa las reglas guardadas y puede consumir tokens. La prueba no guarda la imagen ni envía mensajes.</p></> :
          <p>Elige WhatsApp o Messenger para probar una consulta con texto.</p>}
          <button type="button" className={s.secondary} disabled={!!busy} onClick={()=>void run("Comparando vistas del producto…",async()=>{
            setPreview(undefined);
            setPreview({...await request<Preview>({action:"testViews",channel,image:photo}),channel});
          })}><Eye size={16}/> Probar otro ángulo</button>
          <p>Esta prueba analiza solo la foto. Puede consumir tokens. No activa el reconocimiento en el canal ni envía mensajes.</p>
          {preview?.channel === channel && <div className={s.result}><strong><Check size={16} /> Borrador de prueba</strong><div>{preview.text}</div>
            <AstraEvidence evidence={preview.evidence} /></div>}
        </>}
        <div aria-live="polite">{busy && <p>{busy}</p>}{warning && <div className={s.error}>{warning}</div>}
          {notice && <div className={s.notice}>{notice}</div>}</div>
      </section>
      {photo && <section className={s.card}>
        <h2>Vincular a una ficha</h2>
        <p>Elige el producto exacto, incluido color y versión. Si aparecen varios, recorta la imagen antes de añadirla.</p>
        <div className={s.pair}>
          <label>Origen<select value={origin} onChange={e => setOrigin(e.target.value)}>
            {visualSources.map(source => <option key={source} value={source}>{source === "TikTok" ? "TikTok sin identificar" : source}</option>)}</select></label>
          <label>Código del catálogo<input maxLength={64} value={code} placeholder="Ej. N1434" onChange={e => { setCode(e.target.value); setProduct(undefined); }} /></label>
        </div>
        <button className={s.secondary} disabled={!code.trim()} type="button" onClick={() => void run("Buscando…", async () => {
          setProduct(undefined); setProduct((await request<{ product: Product }>({ action: "lookup", code })).product);
        })}><Search size={15} /> Ver ficha</button>
        {product && <>
          <div className={s.refRow}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {product.localImageUrl && <img src={product.localImageUrl} alt={"Catálogo " + product.code} />}
            <div><b>{product.name}</b><p>{product.isVisible ? "Visible" : "Oculto"} · Stock {product.stockUnits}</p></div>
          </div>
          <p>Para reconocer el empaque, añade una descripción precisa como «consola de videojuegos de caja verde». Para vincular una publicación, pega el enlace directo del video o de la foto.</p>
          <label>Publicación de Facebook, Instagram o TikTok (opcional)<input type="url" maxLength={512} value={sourceUrl} onChange={e=>setSourceUrl(e.target.value)} /></label>
          {sourceUrl && <>
            <p>Completa las fechas solo si comprobaste la vigencia de la oferta. Astra cotizará el precio actual de la tienda.</p>
            <label>Desde<input type="date" value={start} onChange={e=>setStart(e.target.value)} /></label>
            <label>Hasta<input type="date" min={start} value={end} onChange={e=>setEnd(e.target.value)} /></label>
            <label>Precio anunciado por unidad en S/ (opcional)<input type="number" step="0.01" min="0.01" value={price} onChange={e=>setPrice(e.target.value)} /></label>
            <label>Unidades mínimas<input type="number" min={1} max={9999} value={minimum} onChange={e=>setMinimum(e.target.value)} /></label>
          </>}
          <label>Palabras de búsqueda opcionales<input maxLength={240} placeholder="Hasta seis, separadas por comas" value={terms} onChange={e => setTerms(e.target.value)} /></label>
          <p>La referencia ayuda a identificar. El precio, el stock y la foto para enviar provienen del catálogo. Si el producto está oculto, se pedirá confirmación.</p>
          <button type="button" className={s.main} onClick={() => save(product)}><Plus size={15} /> Confirmar y vincular a {product.code}</button>
        </>}
      </section>}
    </div>
    <section id="astra-prueba" className={s.card}>
      <h2><Images size={18} /> Referencias guardadas</h2>
      <p>{library ? library.total + (library.total === 1 ? " imagen · " : " imágenes · ") + library.products + (library.products === 1 ? " producto" : " productos") : "Cargando referencias…"}</p>
      <form className={s.refSearch} onSubmit={e => { e.preventDefault(); setQuery({ filter: filter.trim(), page: 0 }); }}>
        <input aria-label="Buscar referencias" placeholder="Código, palabra u origen" maxLength={64} value={filter} onChange={e => setFilter(e.target.value)} />
        <button type="submit" aria-label="Buscar"><Search size={17} /></button>
      </form>
      {library?.rows.map(row => <div key={row.file} className={s.refRow}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={api + "?file=" + encodeURIComponent(row.file)} loading="lazy" alt={"Referencia " + row.code} />
        <div><b>{row.code}</b><p>{row.origin}</p></div>
        <button type="button" onClick={() => detach(row)} aria-label={"Quitar referencia de " + row.code}><Trash2 size={16} /></button>
      </div>)}
      {library?.count === 0 && <p>Sin referencias para mostrar.</p>}
      {library && library.count > 12 && <div className={s.row}>
        <button type="button" disabled={!query.page} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Anterior</button>
        <span>{query.page + 1} / {Math.ceil(library.count / 12)}</span>
        <button type="button" disabled={(query.page + 1) * 12 >= library.count} onClick={() => setQuery({ ...query, page: query.page + 1 })}>Siguiente</button>
      </div>}
    </section>
  </fieldset>;
}
