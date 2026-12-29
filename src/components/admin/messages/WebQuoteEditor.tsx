"use client";

import { useEffect, useId, useRef, useState } from "react";
import { FileText, Plus, Save, Search, Trash2, X } from "lucide-react";
import { quoteDocumentPath } from "@/lib/quote-document";
import { webMoney } from "@/lib/web-order";
import {
  advisorQuoteItemKey, advisorQuotePrice, maxAdvisorQuoteLines, type AdvisorQuoteEditorData,
  type AdvisorQuoteItem, type AdvisorQuoteProduct,
} from "@/lib/web-advisor-quote";
import { QuoteDocuments } from "./QuoteDocuments";
import styles from "./advisor-catalog.module.css";

type Props = {
  conversationId: string;
  receiptId: string;
  customer: string;
  disabled: boolean;
  onClose: () => void;
  channel?: string;
  send?: (text: string, media?: string, type?: string) => Promise<void>;
};
const money = (value: number) => webMoney(value, "S/");

async function request<T>(url: string, signal: AbortSignal, body?: object): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store", signal,
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "No se pudo completar la operación.");
  return result;
}

export function WebQuoteEditor({ conversationId, receiptId, customer, disabled, onClose, send, channel = "WEB" }: Props) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const loadSignal = useRef<AbortController | null>(null);
  const actionLock = useRef(false);
  const [record, setRecord] = useState<AdvisorQuoteEditorData>();
  const [items, setItems] = useState<AdvisorQuoteItem[]>([]);
  const [products, setProducts] = useState<AdvisorQuoteProduct[]>([]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<AdvisorQuoteProduct[]>([]);
  const [busy, setBusy] = useState(true);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState("Cargando productos del pedido…");
  const endpoint = "/api/admin/conversations/" + encodeURIComponent(conversationId) + "/quote-draft?" + new URLSearchParams({ channel });
  const view = endpoint + "&" + new URLSearchParams({ receiptId });

  useEffect(() => {
    const controller = new AbortController();
    loadSignal.current = controller;
    if (!dialog.current?.open) dialog.current?.showModal();
    void request<AdvisorQuoteEditorData>(view, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]))
      .then(data => {
        if (controller.signal.aborted) return;
        setRecord(data);
        setItems(data.items);
        setProducts(data.products);
        setStatus(data.generationStatus ?? "");
      })
      .catch(error => { if (!controller.signal.aborted) setStatus(error.message || "No se pudo abrir la cotización."); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => { controller.abort(); };
  }, [view]);

  const dirty = JSON.stringify(items) !== JSON.stringify(record?.items);
  const lines = items.map(item => {
    const product = products.find(row => row.code === item.code);
    const price = advisorQuotePrice(item, product);
    const stockNeeded = item.quantity * (item.mode === "box" ? product?.unitsPerBox ?? 1 : 1);
    return { item, product, price, stockNeeded };
  });
  const valid = items.length > 0 && items.every(item =>
    Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 2147483647);
  const canGenerate = valid && items.length <= maxAdvisorQuoteLines && lines.every(({ item, product, price, stockNeeded }) =>
    item.mode === "unit" && product && price > 0 && stockNeeded <= product.stockUnits);
  const total = lines.reduce((sum, { item, price }) => sum + item.quantity * price, 0);
  const locked = busy || sending;
  const document = dirty ? undefined : record?.document;

  async function run(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (disabled || actionLock.current || locked || !loadSignal.current) return;
    const signal = loadSignal.current.signal;
    actionLock.current = true;
    setBusy(true);
    setStatus(label);
    try {
      await task(signal);
    } catch (error) {
      if (!signal.aborted) setStatus(error instanceof Error ? error.message : "Revisa la cotización y vuelve a intentar.");
    } finally {
      actionLock.current = false;
      if (!signal.aborted) setBusy(false);
    }
  }

  function save(generate: boolean) {
    if (!record || !valid || (generate && !canGenerate)) return;
    void run(generate ? "Generando PDF en el ERP…" : "Guardando borrador…", async signal => {
      let current = record;
      if (dirty || !current.version) {
        const result = await request<{ version: string }>(endpoint, AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          { action: "save", receiptId, version: current.version, items });
        const changed = result.version !== current.version;
        current = { ...current, items, version: result.version, ...(changed ? { document: undefined } : {}) };
        setRecord(current);
      }
      if (!generate) {
        setStatus("Borrador guardado en este chat.");
        return;
      }
      try {
        const pdf = await request<{ id: string; number: string }>(endpoint, AbortSignal.any([signal, AbortSignal.timeout(55000)]),
          { action: "generate", receiptId, version: current.version, prices: lines.map(line => line.price) });
        const latest = await request<AdvisorQuoteEditorData>(view, AbortSignal.any([signal, AbortSignal.timeout(15000)]));
        if (latest.document?.id !== pdf.id) throw Error("El borrador cambió. Vuelve a abrirlo para ver la última versión.");
        setRecord(latest);
        setStatus("PDF generado.");
      } catch (error) {
        if (signal.aborted) return;
        const latest = await request<AdvisorQuoteEditorData>(view, AbortSignal.any([signal, AbortSignal.timeout(15000)])).catch(() => null);
        if (latest?.version === current.version) {
          setRecord(latest);
          setProducts(latest.products);
        }
        throw error;
      }
    });
  }

  function search() {
    void run("Buscando productos…", async signal => {
      const rows = await request<AdvisorQuoteProduct[]>(view + "&" + new URLSearchParams({ q: query.trim() }),
        AbortSignal.any([signal, AbortSignal.timeout(15000)]));
      setFound(rows);
      setStatus(rows.length ? "" : "No se encontraron productos.");
    });
  }

  function add(product: AdvisorQuoteProduct) {
    setProducts(old => [...old.filter(row => row.code !== product.code), product]);
    setItems(old => [...old, { code: product.code, mode: "unit", quantity: 1 }]);
    setFound([]);
    setQuery("");
  }

  return (
    <dialog ref={dialog} className={styles.quoteEditor} aria-labelledby={heading} onClose={onClose}
      onCancel={event => { if (locked) event.preventDefault(); }}>
      <section className={styles.panel}>
        <header className={styles.head}>
          <div>
            <h2 id={heading}>Editar cotización</h2>
            {record && <small>Pedido {record.number} · Solo productos</small>}
          </div>
          <button type="button" aria-label="Cerrar cotización" disabled={locked} onClick={() => dialog.current?.close()}><X size={20} /></button>
        </header>
        {record && <>
          <div className={styles.quoteEditorLines}>
            {lines.map(({ item, product, price, stockNeeded }) => {
              const key = advisorQuoteItemKey(item);
              return <div className={styles.quoteEditorLine} key={key}>
                <div><small>{item.code} · {item.mode === "box" ? "Caja" : "Unidad"}</small>
                  <strong>{product?.name ?? item.code}</strong>
                  <small>{!price ? "Precio no disponible" : money(price) + " c/u"}
                    {product && stockNeeded > product.stockUnits && " · Stock insuficiente"}</small>
                </div>
                <label>Cantidad
                  <input type="number" min={1} max={2147483647} step={1} inputMode="numeric"
                    value={item.quantity || ""} disabled={disabled || locked}
                    aria-label={"Cantidad de " + item.code + (item.mode === "box" ? " en cajas" : " en unidades")}
                    onChange={event => {
                      const quantity = Number(event.currentTarget.value);
                      setItems(old => old.map(row => advisorQuoteItemKey(row) === key ? { ...row, quantity } : row));
                    }} />
                </label>
                <b>{price ? money(price * item.quantity) : "—"}</b>
                <button type="button" aria-label={"Quitar " + item.code + (item.mode === "box" ? " en cajas" : "")}
                  disabled={disabled || locked} onClick={() => setItems(old => old.filter(row => advisorQuoteItemKey(row) !== key))}>
                  <Trash2 size={17} />
                </button>
              </div>;
            })}
            {!items.length && <p>Agrega un producto para continuar.</p>}
          </div>
          <form className={styles.quoteEditorSearch} onSubmit={event => { event.preventDefault(); search(); }}>
            <input type="search" aria-label="Buscar producto para la cotización" placeholder="Código o nombre del producto" maxLength={100}
              value={query} onChange={event => { setQuery(event.currentTarget.value); setFound([]); }} disabled={disabled || locked} />
            <button type="submit" disabled={disabled || locked || query.trim().length < 2}><Search size={16} /> Buscar</button>
          </form>
          {found.map(product => <button type="button" className={styles.quoteEditorResult} key={product.code}
            disabled={disabled || locked || items.length >= 500 || items.some(item => item.mode === "unit" && item.code === product.code)}
            onClick={() => add(product)}><Plus size={17} /> {product.code} · {product.name}</button>)}
          <footer className={styles.quoteEditorActions}>
            <strong>Total productos {document ? money(Math.round(document.total * 100)) : money(total)}</strong>
            {items.some(item => item.mode === "box") && <small>El ERP admite unidades para este PDF. Puedes guardar las cajas en el borrador.</small>}
            {items.length > maxAdvisorQuoteLines && <small>El PDF admite hasta {maxAdvisorQuoteLines} líneas.</small>}
            <div>
              <button type="button" disabled={disabled || locked || !valid || (!dirty && !!record.version)}
                onClick={() => save(false)}><Save size={16} /> Guardar borrador</button>
              {!document && <button type="button" className={styles.primary} disabled={disabled || locked || !canGenerate}
                onClick={() => save(true)}><FileText size={16} /> Generar PDF</button>}
            </div>
            {document && !send && <a href={quoteDocumentPath(document.id)} target="_blank" rel="noreferrer">Ver PDF · {document.number}</a>}
            {document && send && <QuoteDocuments key={document.id} chat={{ channel: "WEB", conversationId }}
              customer={customer} prepared={document} disabled={disabled} send={send} setBusy={setSending} />}
          </footer>
        </>}
        {status && <small role="status">{status}</small>}
      </section>
    </dialog>
  );
}
