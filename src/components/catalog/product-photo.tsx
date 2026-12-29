"use client";

import Image from "next/image";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Images, Maximize, Minus, Package, Play, Plus, X } from "lucide-react";
import type { GalleryItem } from "@/lib/web-product-gallery";
import { useChatPhoto } from "@/components/use-chat-photo";
import styles from "./product-photo.module.css";

export type PhotoDetails = { src: string; title: string; code: string; ratio: number };

export function ProductPhoto({ src, title, code, variant, onPreview, hideGalleryLabel }: {
  src: string | null; title: string; code: string; variant: "card" | "message" | "thumb";
  onPreview?: (photo: PhotoDetails) => void;
  hideGalleryLabel?: boolean;
}) {
  const image = useRef<HTMLImageElement>(null);
  const { source, onError } = useChatPhoto(src);
  const [local, setLocal] = useState<PhotoDetails>();
  function show() {
    const img = image.current;
    if (!src) return;
    (onPreview ?? setLocal)({ src: source || src, title, code, ratio: img?.naturalHeight ? img.naturalWidth / img.naturalHeight : 1 });
  }
  return <>
    <button type="button" data-reply-image={variant === "message" || undefined} className={`${styles.photo} ${styles[variant]}`} onClick={show}
      disabled={!src} aria-haspopup="dialog" aria-label={src ? "Ver galería de " + title : "Foto no disponible"}>
      {source ?
        <Image ref={image} unoptimized src={source} width={600} height={900} alt={title} onError={onError} />
        : <span><Package size={22} />{variant !== "thumb" && "Foto no disponible"}</span>}
      {src && !hideGalleryLabel && <span><Images size={16} />{variant === "thumb" ? "Galería" : "Ver galería"}</span>}
    </button>
    {local && <PhotoViewer photo={local} close={() => setLocal(undefined)} />}
  </>;
}

function GalleryPhoto({ src, title, initialRatio, zoom, change }: {
  src: string; title: string; initialRatio: number; zoom: number; change: (value: number) => void;
}) {
  const [ratio, setRatio] = useState(initialRatio);
  const { source, onError } = useChatPhoto(src);
  if (!source) return <p role="status">No se pudo cargar esta foto.</p>;
  return <button type="button" className={styles.picture} onClick={() => change(zoom === 1 ? 2 : 1)}
    aria-label={zoom === 1 ? "Acercar foto" : "Ver foto completa"} aria-pressed={zoom > 1}
    style={{ width: `min(${100 * zoom}cqw, ${100 * zoom * ratio}cqh)`, aspectRatio: String(ratio) }}>
    <Image unoptimized fill loading="eager" src={source} alt={title} draggable={false}
      onLoad={({ currentTarget: img }) => setRatio(img.naturalWidth / img.naturalHeight)}
      onError={onError} />
  </button>;
}

function GalleryVideo({ item, title }: { item: Exclude<GalleryItem, { kind: "photo" }>; title: string }) {
  const [failed, setFailed] = useState(false);
  const clip = useRef<HTMLVideoElement>(null);
  useLayoutEffect(() => {
    const el = clip.current;
    return () => el?.pause();
  }, []);
  if (failed) return <p role="status">Este video no está disponible.</p>;
  if (item.kind === "youtube") {
    return <iframe className={styles.player} title={title} data-vertical={item.vertical}
      src={`https://www.youtube-nocookie.com/embed/${item.id}?playsinline=1&rel=0`}
      referrerPolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture" allowFullScreen
      onError={() => setFailed(true)} />;
  }
  return <video ref={clip} className={styles.clip} controls playsInline preload="metadata" src={item.src}
    aria-label={title} onError={() => setFailed(true)} />;
}

function Thumbnail({ item }: { item: GalleryItem }) {
  const [failed, setFailed] = useState(false);
  if (item.kind === "photo") return <Image unoptimized fill src={item.src} alt="" />;
  if (item.kind === "youtube" && !failed) return <>
    <Image fill unoptimized className={styles.poster} referrerPolicy="no-referrer" alt=""
      src={`https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`} onError={() => setFailed(true)} />
    <span className={styles.play}><Play size={13} fill="currentColor" /></span>
  </>;
  return <><Play size={16} fill="currentColor" /> Video</>;
}

function useProductGallery(photo: PhotoDetails) {
  const [items, setItems] = useState<GalleryItem[]>([{ kind: "photo", src: photo.src }]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    let active = true;
    void (async () => {
      try {
        const response = await fetch("/api/shop-assistant/gallery?code=" + encodeURIComponent(photo.code), {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const data: { items: GalleryItem[] } = await response.json();
        if (!active) return;
        // An advisor may have sent a specific gallery photo rather than the cover.
        const file = photo.src.startsWith("/api/catalogo/fotos/") ? photo.src.split("/").at(-1) : null;
        const selected = data.items.findIndex(m => m.kind === "photo" &&
          (m.src === photo.src || (file && m.src === "/uploads/products/" + file)));
        if (selected > 0) data.items.unshift(...data.items.splice(selected, 1));
        // A newer gallery may no longer include the picture in the conversation.
        if (selected < 0 && photo.src.startsWith("/uploads/products/")) {
          data.items.unshift({ kind: "photo", src: photo.src });
        }
        if (data.items.length) setItems(data.items);
        setState("ready");
      } catch {
        if (active) setState("error");
      } finally { window.clearTimeout(timeout); }
    })();
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [photo, attempt]);
  return { items, state, retry: () => { setState("loading"); setAttempt(n => n + 1); } };
}

export function PhotoViewer({ photo, close }: { photo: PhotoDetails; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const reel = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const selectedThumb = useRef<HTMLButtonElement>(null);
  const { items, state, retry } = useProductGallery(photo);
  const [index, setIndex] = useState(0);
  const current = items[index];
  const [zoom, setZoom] = useState(1);
  const center = useRef({ x: .5, y: .5 });

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  function move(next: number) {
    const row = reel.current!;
    if (!items[next] || next === index) return;
    setZoom(1);
    row.scrollTo({ left: next * row.clientWidth, behavior: "instant" });
    setIndex(next);
  }
  useLayoutEffect(() => {
    selectedThumb.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [index]);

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
  }, [zoom, index]);

  return <dialog ref={dialog} className={styles.viewer} aria-label="Galería del producto"
    onKeyDown={event => {
      if (event.target instanceof HTMLVideoElement || zoom > 1) return;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        move(index + (event.key === "ArrowRight" ? 1 : -1));
      }
    }}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}>
    <header>
      <div>
        <strong>{photo.title}</strong>
        <small aria-live="polite">{state === "loading" ? "Cargando galería…" : items.length > 1 &&
          `${current.kind === "photo" ? "Foto" : "Video"} · ${index + 1} de ${items.length}`}</small>
      </div>
      <button type="button" onClick={close} aria-label="Cerrar galería"><X /></button>
    </header>
    <div ref={reel} className={styles.reel} data-zoomed={zoom > 1}
      onScroll={({ currentTarget: row }) => {
        const next = Math.round(row.scrollLeft / row.clientWidth);
        if (zoom === 1 && items[next] && index !== next) setIndex(next);
      }}>
      {items.map((item, i) => <div className={styles.stage} key={i} ref={index === i ? stage : undefined}
        aria-hidden={index !== i} inert={index !== i}>
        {item.kind === "photo" ? Math.abs(index - i) <= 1 &&
          <GalleryPhoto key={item.src} src={item.src} title={photo.title} initialRatio={photo.ratio}
            zoom={index === i ? zoom : 1} change={change} /> :
          index === i && <GalleryVideo item={item} title={`Video de ${photo.title}`} />}
      </div>)}
    </div>
    <footer>
      {state === "error" && <button type="button" className={styles.retry} onClick={retry}>Reintentar cargar galería</button>}
      {current.kind === "photo" && <div className={styles.tools}>
        <button type="button" aria-label="Reducir zoom" disabled={zoom <= 1} onClick={() => change(zoom - .5)}><Minus /></button>
        <output>{zoom * 100}%</output>
        <button type="button" aria-label="Aumentar zoom" disabled={zoom >= 3} onClick={() => change(zoom + .5)}><Plus /></button>
        <button type="button" disabled={zoom === 1} onClick={() => change(1)}><Maximize size={17} /> Ajustar</button>
      </div>}
      {items.length > 1 && <nav className={styles.navigation} aria-label="Fotos y videos">
        <button type="button" aria-label="Anterior" disabled={index === 0} onClick={() => move(index - 1)}><ChevronLeft /></button>
        <div className={styles.thumbs}>
          {items.map((item, i) => <button type="button" key={i} ref={index === i ? selectedThumb : undefined}
            aria-label={`${item.kind === "photo" ? "Foto" : "Video"} ${i + 1} de ${items.length}`}
            aria-current={index === i} onClick={() => move(i)}>
            <Thumbnail item={item} />
          </button>)}
        </div>
        <button type="button" aria-label="Siguiente" disabled={index === items.length - 1} onClick={() => move(index + 1)}><ChevronRight /></button>
      </nav>}
    </footer>
  </dialog>;
}
