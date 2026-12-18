import { useEffect, useRef, useState } from "react";
import { Loader2, Sparkles, PencilLine, ImagePlus, X } from "lucide-react";
import type { DraftTarget } from "@/lib/astra-review";
import { AstraEvidence } from "./AstraEvidence";
import type { Evidence } from "@/lib/astra-policy";
import styles from "./AstraDraft.module.css";

type Result = { text?: string; revision?: number; evidence?: Evidence; pending?: boolean; error?: string; retryable?: boolean; stale?: boolean };

export function AstraDraft({ channel, conversationId, messageId, onUse }: DraftTarget & {
  onUse?: (text: string, photo?: File) => void;
}) {
  const [version, setVersion] = useState(0);
  const [value, setValue] = useState<Result>({ pending: true });
  const [hidden, setHidden] = useState(false);

  const [checking, setChecking] = useState(false);
  const [warning, setWarning] = useState("");
  const active = useRef<AbortController | null>(null);
  const match = value.evidence?.recognized ? value.evidence.products[0] : undefined;
  const photo = match?.photo;
  const medium = value.evidence?.medium;

  // Only stage a local file. The composer uploads it after the adviser presses Send.
  async function stageProduct(withPhoto: boolean) {
    if (!match || !onUse || !value.text || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const signal = controller.signal;
    const timeout = setTimeout(() => controller.abort(), 20_000);
    setChecking(true);
    setWarning("");
    try {
      let file: File | undefined;
      if (withPhoto) {
        if (!photo || !/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(match.code) ||
            photo !== "/api/telegram/product-image/" + match.code) throw new Error("Foto no disponible.");
        const image = await fetch(photo, { signal, redirect: "error", cache: "no-store" });
        if (!image.ok || !image.headers.get("content-type")?.startsWith("image/jpeg")) throw new Error("Foto no disponible.");
        const blob = await image.blob();
        if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error("Foto no disponible.");
        file = new File([blob], match.code + ".jpg", { type: "image/jpeg" });
      }
      const response = await fetch("/api/admin/astra-draft", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel, conversationId, messageId }), signal, cache: "no-store",
      });
      const latest: Result = await response.json();
      if (signal.aborted) return;
      if (response.status === 202) {
        setValue({ pending: true });
        setVersion(v => v + 1);
        return;
      }
      if (!response.ok || !latest.text) {
        setValue(latest.stale || latest.error ? latest : { error: "Revisa la conversación.", retryable: true });
        return;
      }
      const product = latest.evidence?.products[0];
      if (!latest.evidence?.recognized || latest.text !== value.text || product?.id !== match.id ||
        product?.photo !== photo || latest.revision !== value.revision) {
        setValue(latest);
        setWarning("La sugerencia cambió. Revisa los datos actualizados antes de usarla.");
        return;
      }
      onUse(latest.text, file);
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
    if (hidden) return;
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
          body: JSON.stringify({ channel, conversationId, messageId, retry: version > 0 && polls === 0 }),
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
      active.current = null;
      clearTimeout(timeout);
      clearTimeout(timer);
    };
  }, [channel, conversationId, messageId, version, hidden]);

  if (hidden || value.stale) return null;
  return (
    <aside className={styles.draft} aria-label="Sugerencia de Astra">
      <div className={styles.top}>
        {value.pending ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Sparkles size={15} aria-hidden />}
        <strong>{value.pending ? "Astra está preparando una respuesta…" : value.evidence?.writer === "Respaldo de la tienda" ? "Sugerencia de respaldo" : "Sugerencia de Astra"}</strong>
        {value.text && <span>{medium === "image" ? "Foto · " : medium === "audio" ? "Audio · " : ""}Sin enviar</span>}
        <button type="button" className={styles.close} title="Descartar" aria-label="Descartar sugerencia"
          onClick={() => setHidden(true)}><X size={16} /></button>
      </div>
      {value.text && <div className={styles.body}>
        <div className={styles.quote}>
          {photo && <a href={photo} target="_blank" rel="noopener noreferrer" title="Ampliar la foto del producto">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo} alt={"Foto de " + match?.code} width={64} height={64} />
          </a>}
          <p role="status">{value.text}</p>
        </div>
        {onUse ? <div className={styles.choices}>
          {photo && <button type="button" disabled={checking} className={styles.withPhoto} onClick={() => void stageProduct(true)}>
            <ImagePlus size={15} aria-hidden /> Usar con foto
          </button>}
          <button type="button" disabled={checking} className={styles.use} onClick={() => match ? void stageProduct(false) : onUse(value.text!)}>
            <PencilLine size={14} aria-hidden /> {photo ? "Solo texto" : "Usar y editar"}
          </button>
        </div> : <small>Toma el chat para usarla.</small>}
      </div>}
      {match && !photo && <small>Sin foto disponible o desactivada en las reglas.</small>}
      {(checking || warning) && <div role="status">{checking ? "Verificando precio y stock…" : warning}</div>}
      {value.text && value.evidence && <details className={styles.why}>
        <summary>Por qué se sugiere · {value.evidence.reason}
          {value.evidence.products.some(p => p.photo) ? " · Ver fotos" : ""}
        </summary>
        <AstraEvidence evidence={value.evidence} revision={value.revision} />
      </details>}
      {value.error && <div className={styles.body} role="status">{value.error}
        {value.retryable && <button type="button" className={styles.use} onClick={() => {
          setValue({ pending: true });
          setVersion(v => v + 1);
        }}>Reintentar</button>}
      </div>}
    </aside>
  );
}
