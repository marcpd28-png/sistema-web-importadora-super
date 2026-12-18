"use client";

import Image from "next/image";
import { useLayoutEffect, useRef, useState } from "react";
import { Maximize, Minus, Package, Plus, X, ZoomIn } from "lucide-react";
import styles from "./product-photo.module.css";

export type PhotoDetails = { src: string; title: string; code: string; ratio: number };

export function ProductPhoto({ src, title, code, variant, onPreview }: {
  src: string | null; title: string; code: string; variant: "card" | "message" | "thumb";
  onPreview?: (photo: PhotoDetails) => void;
}) {
  const image = useRef<HTMLImageElement>(null);
  const [failed, setFailed] = useState<string>();
  const [local, setLocal] = useState<PhotoDetails>();
  const available = src && src !== failed;
  function show() {
    const img = image.current;
    if (!src || !img?.naturalHeight) return;
    (onPreview ?? setLocal)({ src, title, code, ratio: img.naturalWidth / img.naturalHeight });
  }
  return <>
    <button type="button" className={`${styles.photo} ${styles[variant]}`} onClick={show}
      disabled={!available} aria-haspopup="dialog" aria-label={available ? "Ampliar imagen de " + title : "Foto no disponible"}>
      {available ? <>
        <Image ref={image} unoptimized src={src} width={600} height={900} alt={title} onError={() => setFailed(src)} />
        <span><ZoomIn size={16} />{variant === "thumb" ? "Ampliar" : "Ampliar foto"}</span>
      </> : <span><Package size={22} />{variant !== "thumb" && "Foto no disponible"}</span>}
    </button>
    {local && <PhotoViewer photo={local} close={() => setLocal(undefined)} />}
  </>;
}

export function PhotoViewer({ photo, close }: { photo: PhotoDetails; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState(false);
  const center = useRef({ x: .5, y: .5 });

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  // Keep the same part of the poster in view when changing magnification.
  function change(next: number) {
    const box = stage.current!;
    center.current = {
      x: (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth,
      y: (box.scrollTop + box.clientHeight / 2) / box.scrollHeight,
    };
    setZoom(next);
  }
  useLayoutEffect(() => {
    const box = stage.current!;
    box.scrollLeft = center.current.x * box.scrollWidth - box.clientWidth / 2;
    box.scrollTop = center.current.y * box.scrollHeight - box.clientHeight / 2;
  }, [zoom]);

  return <dialog ref={dialog} className={styles.viewer} aria-label={"Foto del producto " + photo.code}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}>
    <header>
      <strong>{photo.title}</strong>
      <button type="button" onClick={close} aria-label="Cerrar imagen"><X /></button>
    </header>
    <div ref={stage} className={styles.stage}>
      {failed ? <p role="status">No se pudo cargar esta foto.</p> :
        <button type="button" className={styles.picture} onClick={() => change(zoom === 1 ? 2 : 1)}
          aria-label={zoom === 1 ? "Acercar foto" : "Ver foto completa"} aria-pressed={zoom > 1}
          style={{ width: `min(${100 * zoom}cqw, ${100 * zoom * photo.ratio}cqh)`, aspectRatio: String(photo.ratio) }}>
          <Image unoptimized fill loading="eager" src={photo.src} alt={photo.title} onError={() => setFailed(true)} />
        </button>}
    </div>
    {!failed && <footer>
      <button type="button" aria-label="Reducir zoom" disabled={zoom <= 1} onClick={() => change(zoom - .5)}><Minus /></button>
      <output>{zoom * 100}%</output>
      <button type="button" aria-label="Aumentar zoom" disabled={zoom >= 3} onClick={() => change(zoom + .5)}><Plus /></button>
      <button type="button" disabled={zoom === 1} onClick={() => change(1)}><Maximize size={17} /> Ajustar</button>
    </footer>}
  </dialog>;
}
