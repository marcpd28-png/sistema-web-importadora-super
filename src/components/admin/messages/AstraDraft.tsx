import { useEffect, useRef, useState } from "react";
import { Loader2, Sparkles, PencilLine, ImagePlus, RefreshCw, Send, X } from "lucide-react";
import type { DraftTarget } from "@/lib/astra-review";
import { AstraEvidence } from "./AstraEvidence";
import { CatalogPhotoReply } from "@/components/catalog/CatalogPhotoReply";
import { checkPrice, ModelCards } from "./AstraModels";
import { catalogAttachment, sameModels, suggestionItems, type ModelList } from "@/lib/astra-suggestion";
import type { Evidence } from "@/lib/astra-policy";
import styles from "./AstraDraft.module.css";

type Result = { text?: string; revision?: number; evidence?: Evidence; pending?: boolean; error?: string; retryable?: boolean; stale?: boolean };

type DraftRequest = { action: "read" | "retry" | "regenerate"; previous?: string };

export function AstraDraft({ channel, conversationId, messageId, advisor = false, composing = false, onUse, onReview, onSend }: DraftTarget & {
  advisor?: boolean;
  composing?: boolean;
  onUse?: (text: string, photo?: File | string) => void;
  onReview?: (list: ModelList) => void;
  onSend?: (list: ModelList) => void;
}) {
  const [request, setRequest] = useState<DraftRequest>({ action: "read" });
  const [value, setValue] = useState<Result>({ pending: true });
  const [hidden, setHidden] = useState(false);
  const compact = hidden || (composing && request.action === "read");

  const [checking, setChecking] = useState(false);
  const [warning, setWarning] = useState("");
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const active = useRef<AbortController | null>(null);
  const list: ModelList | undefined = value.evidence && value.text ? {
    target: { channel, conversationId, messageId }, revision: value.revision, text: value.text,
    evidence: value.evidence, products: suggestionItems(value.evidence, value.text),
  } : undefined;
  const models = list && (list.products.length > 1 || value.evidence?.comparison && !list.products[0].summary)
    ? list.products : undefined;
  const match = !models && list?.products[0].photo ? list.products[0] : undefined;
  const photoCount = list?.products.filter(p => p.photo).length ?? 0;
  const priceAlert = value.evidence?.products.some(checkPrice);
  const omitted = value.evidence?.products.reduce((n, p) => n + (p.omitted ?? 0), 0) ?? 0;
  const photo = match?.photo;
  const showPhoto = !models && photo && photo !== failedPhoto;
  const medium = value.evidence?.medium;
  const catalog = value.evidence?.catalogLink;

  function loadSuggestion(action: DraftRequest["action"]) {
    setRequest({ action, previous: value.text });
    setValue({ pending: true });
    setWarning("");
    setFailedPhoto(undefined);
    setHidden(false);
  }

  function applySuggestion(text: string, file?: File | string) {
    onUse?.(text, file);
    setRequest({ action: "read" });
  }

  // Chat Web can use the verified local path. Other channels upload the JPEG on Send.
  async function stageProduct(withPhoto: boolean) {
    if (!list || !onUse || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const signal = controller.signal;
    const timeout = setTimeout(() => controller.abort(), 20_000);
    setChecking(true);
    setWarning("");
    try {
      const file = withPhoto && match ? await catalogAttachment(match, channel, signal) : undefined;
      const response = await fetch("/api/admin/astra-draft", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel, conversationId, messageId }), signal, cache: "no-store",
      });
      const latest: Result = await response.json();
      if (signal.aborted) return;
      if (response.status === 202) {
        loadSuggestion("read");
        return;
      }
      if (!response.ok || !latest.text) {
        setValue(latest.stale || latest.error ? latest : { error: "Revisa la conversación.", retryable: true });
        return;
      }
      if (!latest.evidence || latest.text !== list.text || latest.evidence.batchDigest !== list.evidence.batchDigest ||
          !sameModels(list.evidence.products, latest.evidence.products) ||
          !sameModels(list.products, suggestionItems(latest.evidence, latest.text)) || latest.revision !== list.revision) {
        setValue(latest);
        setWarning("La sugerencia cambió. Revisa los datos actualizados antes de usarla.");
        return;
      }
      applySuggestion(latest.text, file);
    } catch {
      if (active.current === controller) setWarning(withPhoto
        ? "No se pudo preparar la foto o verificar la ficha. Reintenta o elige solo texto."
        : "No se pudieron verificar los datos. Intenta nuevamente.");
    } finally {
      clearTimeout(timeout);
      if (active.current === controller) { active.current = null; setChecking(false); }
    }
  }

  useEffect(() => {
    if (compact) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let polls = 0;
    const timeout = setTimeout(() => {
      abort.abort();
      clearTimeout(timer);
      setValue({ error: "La sugerencia está tardando.", retryable: true });
    }, 125_000);
    const load = async () => {
      try {
        const response = await fetch("/api/admin/astra-draft", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channel, conversationId, messageId,
            ...(polls === 0 && request.action !== "read" ? { [request.action]: true } : {}) }),
          signal: abort.signal, cache: "no-store",
        });
        const result: Result = await response.json();
        if (abort.signal.aborted) return;
        if (response.status === 202) {
          polls++;
          timer = setTimeout(load, polls < 4 ? 1500 : 3000);
          return;
        }
        clearTimeout(timeout);
        setValue(response.ok || result.error ? result : { stale: true });
        if (request.action === "regenerate" && result.text && request.previous === result.text) {
          setWarning("Superbot revisó el chat y mantuvo la misma respuesta.");
        }
      } catch {
        if (abort.signal.aborted) return;
        clearTimeout(timeout);
        setValue({ error: "No se pudo consultar la sugerencia.", retryable: true });
      }
    };
    void load();
    return () => {
      abort.abort();
      active.current?.abort();
      clearTimeout(timeout);
      clearTimeout(timer);
    };
  }, [channel, conversationId, messageId, request, compact]);

  if (value.stale) return onUse && value.error ? <small role="status">{value.error}</small> : null;
  const regenerate = onUse && <button type="button" className={styles.regenerate} disabled={checking}
    aria-label="Regenerar sugerencia" title="Generar otra sugerencia con los últimos mensajes del chat"
    onClick={() => loadSuggestion("regenerate")}>
    <RefreshCw size={14} aria-hidden /> {compact ? "Regenerar sugerencia" : "Regenerar"}
  </button>;
  if (compact) return regenerate || null;
  return (
    <aside className={styles.draft} aria-label="Sugerencia de Superbot">
      <div className={styles.top}>
        {value.pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Sparkles size={15} aria-hidden />}
        <strong role="status">{value.pending
          ? request.action === "regenerate" ? "Regenerando con los últimos mensajes…" : "Superbot está preparando una respuesta…"
          : value.evidence?.writer === "Respaldo de la tienda" ? "Sugerencia de respaldo" : "Sugerencia de Superbot"}</strong>
        {value.text && <span>{medium === "image" ? "Foto · " : medium === "audio" ? "Audio · " : ""}Sin enviar</span>}
        <button type="button" className={styles.close} title="Descartar" aria-label="Descartar sugerencia"
          onClick={() => setHidden(true)}><X size={16} /></button>
      </div>
      {value.text && priceAlert && <div role="status" className={styles.priceAlert}>
        Hay fichas con precio de S/ 1 o menos. Verifica ese precio antes de enviar.
      </div>}
      {value.text && omitted > 0 && <small role="status">{value.evidence?.photoIntent === "avoid"
        ? "El cliente pidió solo texto." : omitted === 1 ? "Se omitió 1 foto ya enviada." : "Se omitieron " + omitted + " fotos ya enviadas."}</small>}
      {value.text && catalog && <small>{catalog.photos} fotos disponibles · <a href={catalog.url} target="_blank"
        rel="noopener noreferrer">Revisar el catálogo filtrado</a></small>}
      {value.text && <div className={styles.body}>
        {models ? <ModelCards products={models} /> : showPhoto ? <CatalogPhotoReply text={value.text} photo={photo} compact onUnavailable={() => setFailedPhoto(photo)} />
          : <p role="status">{value.text}</p>}
        {onUse ? <div className={styles.choices}>
          {regenerate}
          {models && list && onReview && <button type="button" disabled={checking} className={styles.use}
            onClick={() => onReview(list)}>
            <ImagePlus size={15} aria-hidden /> Revisar {models.length} mensajes
          </button>}
          {showPhoto && !composing && <button type="button" disabled={checking} className={styles.use} onClick={() => void stageProduct(true)}>
            <ImagePlus size={15} aria-hidden /> Usar con foto
          </button>}
          <button type="button" disabled={checking} className={styles.use} onClick={() => value.evidence?.products.length || value.evidence?.bundle ? void stageProduct(false) : applySuggestion(value.text!)}>
            <PencilLine size={14} aria-hidden /> {composing ? "Reemplazar texto" : catalog ? "Usar enlace y editar" : showPhoto || models ? "Solo texto" : "Usar y editar"}
          </button>
          {list && onSend && !priceAlert && <button type="button" className={styles.withPhoto}
            disabled={checking || !!(photo && failedPhoto === photo)} onClick={() => onSend(list)}
            title="Enviar la sugerencia completa sin editar">
            <Send size={14} aria-hidden /> {photoCount === 1 ? "Enviar con foto" : photoCount > 1
              ? "Enviar con " + photoCount + " fotos" : list.products.length > 1 ? "Enviar todo" : "Enviar"}
          </button>}
        </div> : <small>Toma el chat para usarla.</small>}
      </div>}
      {value.evidence?.recognized && !models && !omitted && !catalog && !value.evidence.selected &&
        value.evidence.products[0]?.stock !== 0 && !showPhoto && <small>Sin foto disponible o desactivada en las reglas.</small>}
      {(checking || warning) && <div role="status">{checking ? "Verificando precio y stock…" : warning}</div>}
      {value.text && value.evidence && <details className={styles.why}>
        <summary>Por qué se sugiere{!advisor && <> · {value.evidence.reason}
          {!match && !models && value.evidence.products.some(p => p.photo) ? " · Ver fotos" : ""}</>}
        </summary>
        <AstraEvidence evidence={value.evidence} revision={value.revision} />
      </details>}
      {value.error && <div className={styles.body} role="status">{value.error}
        {!value.retryable && regenerate}
        {value.retryable && <button type="button" className={styles.use} onClick={() => loadSuggestion("retry")}>Reintentar</button>}
      </div>}
    </aside>
  );
}
