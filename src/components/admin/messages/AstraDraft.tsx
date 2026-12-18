import { useEffect, useState } from "react";
import { Loader2, Sparkles, PencilLine, X } from "lucide-react";
import type { DraftTarget } from "@/lib/astra-review";
import { AstraEvidence } from "./AstraEvidence";
import type { Evidence } from "@/lib/astra-policy";
import styles from "./AstraDraft.module.css";

type Result = { text?: string; revision?: number; evidence?: Evidence; pending?: boolean; error?: string; retryable?: boolean; stale?: boolean };

export function AstraDraft({ channel, conversationId, messageId, onUse }: DraftTarget & {
  onUse?: (text: string) => void;
}) {
  const [version, setVersion] = useState(0);
  const [value, setValue] = useState<Result>({ pending: true });
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (hidden) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let polls = 0;
    const timeout = setTimeout(() => {
      abort.abort();
      clearTimeout(timer);
      setValue({ error: "La sugerencia está tardando.", retryable: true });
    }, 50_000);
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
        {value.text && <span>Sin enviar</span>}
        <button type="button" className={styles.close} title="Descartar" aria-label="Descartar sugerencia"
          onClick={() => setHidden(true)}><X size={16} /></button>
      </div>
      {value.text && <div className={styles.body}>
        <p role="status">{value.text}</p>
        {onUse ? <button type="button" className={styles.use} onClick={() => onUse(value.text!)}>
          <PencilLine size={14} aria-hidden /> Usar y editar
        </button> : <small>Toma el chat para usarla.</small>}
      </div>}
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
