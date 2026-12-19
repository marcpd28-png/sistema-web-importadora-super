import { useEffect, useRef, useState } from "react";
import { Loader2, Send, X } from "lucide-react";
import { catalogPhotoCode } from "@/lib/telegram-product-image";
import { deliverSuggestion, type Item, type ModelList, type SendPart } from "@/lib/astra-suggestion";
import styles from "./AstraDraft.module.css";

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
  send: SendPart;
}) {
  const { products } = list;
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
    active.current = controller;
    setBusy(true);
    setWarning("");
    const result = await deliverSuggestion(list, controller, send, setSent, captions, selected);
    active.current = null;
    setBusy(false);
    if (!result) return close();
    setStopped(result.stopped);
    setWarning(result.error);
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
