import type { Evidence } from "@/lib/astra-policy";
import styles from "./AstraEvidence.module.css";

export function AstraEvidence({ evidence: e, revision }: { evidence: Evidence; revision?: number }) {
  const photos = e.products.reduce((sum, p) => sum + (p.photo ? 1 : 0) + (p.extraPhotos?.length ?? 0), 0);
  return <div className={styles.evidence}>
    <strong>{e.reason}</strong>
    <div>{e.writer} · {e.history} mensajes previos{revision !== undefined && " · Versión " + revision}</div>
    {e.products.map(p => <div key={p.code} className={styles.product}>
      {p.photo && <a href={p.photo} target="_blank" rel="noopener noreferrer" title="Abrir foto del catálogo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img loading="lazy" src={p.photo} alt={"Foto de " + p.code} width={54} height={54} />
      </a>}
      <span><b>{p.code}</b> · {p.name}<br />{p.price}{p.stock !== undefined && " · Stock " + p.stock}</span>
    </div>)}
    {e.products.length > 0 && <div>Datos al preparar el borrador · {e.catalogLink ? e.catalogLink.photos + " fotos disponibles · Se sugiere un enlace" : photos + " fotos de referencia"} · Sin enviar</div>}
  </div>;
}
