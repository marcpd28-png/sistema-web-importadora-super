import { useEffect, useRef, useState } from "react";
import { Loader2, Send, X } from "lucide-react";
import { photoUploadName } from "@/lib/astra-photo-id";
import { catalogPhotoCode } from "@/lib/telegram-product-image";
import type { Evidence } from "@/lib/astra-policy";
import type { DraftTarget } from "@/lib/astra-review";
import styles from "./AstraDraft.module.css";

type Item = Evidence["products"][number] & { summary?: boolean };
export type ModelList = { target: DraftTarget; revision?: number; products: Item[] };
export type Photo = File | string;

export function reviewItems(evidence?: Evidence, text?: string): Item[] | undefined {
  if (evidence?.catalogLink && text) {
    return [{ summary: true, name: "Catálogo", code: "Catálogo", caption: text, price: "", photo: null }];
  }
  if (!evidence || !(evidence.comparison || (evidence.recognized && evidence.products[0]?.extraPhotos?.length))) return;
  const items: Item[] = evidence.products.flatMap(item => !item.photo && item.omitted ? [] : [
    { ...item, caption: item.caption ?? text },
    ...(item.extraPhotos ?? []).map((photo, i) => ({ ...item, photo, caption: item.code + " · Vista " + (item.photoViews?.[i + 1] ?? i + 2) })),
  ]);
  if ((evidence.gallerySummary || !items.length) && text) {
    items.unshift({ summary: true, name: "Resumen", code: "Resumen", caption: text, price: "", photo: null });
  }
  return items;
}

export async function catalogAttachment(item: Item, channel: DraftTarget["channel"], signal: AbortSignal) {
  const photo = item.photo;
  if (!photo || catalogPhotoCode(photo) !== item.code) throw new Error("Foto no disponible.");
  const image = await fetch(photo, { signal, redirect: "error", cache: "no-store" });
  if (!image.ok || !image.headers.get("content-type")?.startsWith("image/jpeg")) throw new Error("Foto no disponible.");
  const blob = await image.blob();
  if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error("Foto no disponible.");
  return channel === "WEB" ? photo : new File([blob], await photoUploadName(item.code, photo), { type: "image/jpeg" });
}

export function sameModels(a: Item[], b?: Item[]) {
  return a.length === b?.length && a.every((p, i) => p.id === b[i].id && p.code === b[i].code &&
    p.price === b[i].price && p.stock === b[i].stock && p.photo === b[i].photo && p.caption === b[i].caption);
}

export const checkPrice = (item: Item) => /^S\/\.?\s*(?:1(?:[.,]00)?|0[.,]\d{1,2})$/.test(item.price);

export function ModelCards({ products, captions, edit, disabled, included, toggle }: {
  included?: boolean[]; toggle?: (index: number) => void;
  products: Item[]; captions?: string[]; edit?: (index: number, text: string) => void; disabled?: boolean;
}) {
  const [unavailable, setUnavailable] = useState<string[]>([]);
  return <ol className={styles.models} aria-label="Modelos del catálogo">
    {products.map((p, i) => <li className={p.summary ? styles.summary : undefined} key={p.summary ? "summary" : p.code + ":" + (p.photo ?? "")}>
      {toggle && included && <label className={styles.include}><input type="checkbox" checked={included[i]} disabled={disabled}
        onChange={() => toggle(i)} /> Incluir {p.code}</label>}
      {checkPrice(p) && <strong className={styles.priceAlert}>Revisar precio de {p.price}</strong>}
      {p.summary ? (!toggle && <strong>Respuesta sugerida</strong>) : p.photo && catalogPhotoCode(p.photo) === p.code && !unavailable.includes(p.photo)
        ? <a href={p.photo} target="_blank" rel="noopener noreferrer" title={"Ampliar foto de " + p.code}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img loading="lazy" src={p.photo} alt={"Foto de " + p.code} onError={() => setUnavailable(prev => [...prev, p.photo!])} />
        </a>
        : <small>{p.photo ? "Foto no disponible" : "Solo texto"}</small>}
      {edit && captions ? <textarea aria-label={p.summary ? "Resumen de la consulta" : "Mensaje de " + p.code + " · " + (i + 1)} value={captions[i]}
        rows={p.summary ? 8 : 5} maxLength={1000} disabled={disabled || included?.[i] === false} onChange={e => edit(i, e.target.value)} />
        : <span>{p.caption}</span>}
    </li>)}
  </ol>;
}

export function ReviewModels({ list, disabled, send, close, newMessage }: {
  list: ModelList; disabled: boolean; close: () => void; newMessage: boolean;
  send: (text: string, photo: Photo | undefined, signal: AbortSignal) => Promise<void>;
}) {
  const { products, target, revision } = list;
  const [captions, setCaptions] = useState(() => products.map(p => p.caption ?? ""));
  const [included, setIncluded] = useState(() => products.map(() => true));
  const selected = products.flatMap((_, i) => included[i] ? [i] : []);
  const invalid = !selected.length || selected.some(i => !captions[i].trim());
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const [warning, setWarning] = useState("");
  const [stopped, setStopped] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => { if (newMessage) active.current?.abort(); }, [newMessage]);
  const blocked = disabled || busy || stopped || newMessage;
  async function deliver() {
    if (active.current || blocked || invalid) return;
    const controller = new AbortController();
    const signal = controller.signal;
    active.current = controller;
    setBusy(true);
    setWarning("");
    let attempted = 0;
    const timeout = setTimeout(() => controller.abort(), 25_000 + selected.length * 1500);
    try {
      // Validate every image and the original conversation before sending the first part.
      const photos = new Map<number, Photo>();
      for (let start = 0; start < selected.length; start += 4) {
        await Promise.all(selected.slice(start, start + 4).map(async i => {
          if (products[i].photo) photos.set(i, await catalogAttachment(products[i], target.channel, signal));
        }));
      }
      const response = await fetch("/api/admin/astra-draft", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal, cache: "no-store",
        body: JSON.stringify(target),
      });
      const latest = await response.json();
      if (!response.ok || !latest.evidence || latest.revision !== revision || !sameModels(products, reviewItems(latest.evidence, latest.text))) {
        setWarning("Cambió la sugerencia o la conversación. Cierra la revisión para ver los datos actuales.");
        setStopped(true);
        return;
      }
      clearTimeout(timeout);
      for (const i of selected) {
        signal.throwIfAborted();
        attempted++;
        await send(captions[i].trim(), photos.get(i), signal);
        photos.delete(i);
        setSent(attempted);
      }
      close();
    } catch {
      // An uncertain delivery must never replay the entire series.
      if (attempted) {
        setStopped(true);
        setWarning("Envío detenido en el mensaje " + attempted + ". Comprueba el historial antes de continuar.");
      } else {
        setWarning("No se pudieron verificar las fotos o los datos. No se envió ningún mensaje. Puedes desmarcar la foto que falta.");
      }
    } finally {
      controller.abort();
      clearTimeout(timeout);
      active.current = null;
      setBusy(false);
    }
  }
  return <aside className={styles.draft} aria-label="Revisar modelos">
    <div className={styles.top}>
      <strong>Revisar {products.length} mensajes</strong>
      <span>{sent ? sent + " de " + selected.length + " enviados" : selected.filter(i => products[i].photo).length + " fotos seleccionadas"}</span>
      <button type="button" className={styles.close} aria-label="Cerrar revisión" disabled={busy} onClick={close}><X size={16} /></button>
    </div>
    {products.some(checkPrice) && <div role="status">Verifica las fichas con precio de S/ 1 o menos antes de enviarlas.</div>}
    <ModelCards products={products} captions={captions} disabled={blocked} included={included}
      toggle={i => setIncluded(items => items.map((on, index) => i === index ? !on : on))}
      edit={(index, text) => setCaptions(current => current.map((value, i) => index === i ? text : value))} />
    {(newMessage || warning) && <div role="alert">{newMessage ? "Llegó un mensaje nuevo. Revisa la conversación." : warning}</div>}
    <div className={styles.choices}>
      <button className={styles.use} type="button" onClick={close} disabled={busy}>{stopped ? "Cerrar" : "Volver"}</button>
      {!busy && !stopped && <button type="button" className={styles.use} disabled={blocked}
        onClick={() => setIncluded(products.map(() => !selected.length))}>{selected.length ? "Desmarcar todos" : "Marcar todos"}</button>}
      {busy && <button type="button" className={styles.use} onClick={() => active.current?.abort()}>Detener</button>}
      {!stopped && <button className={styles.withPhoto} type="button" disabled={blocked || invalid} onClick={deliver}>
        {busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} Enviar {selected.length} {selected.length === 1 ? "mensaje" : "mensajes"}
      </button>}
    </div>
  </aside>;
}
