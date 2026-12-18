"use client";

import type { ReactNode } from "react";
import { catalogPhotoCode } from "@/lib/telegram-product-image";
import styles from "./CatalogPhotoReply.module.css";

export function CatalogPhotoReply({ text, photo, compact, onUnavailable, children }: {
  text: string; photo: string; compact?: boolean; onUnavailable?: () => void; children?: ReactNode;
}) {
  const code = catalogPhotoCode(photo);
  const split = text.indexOf("\n");
  const heading = split > 0 && text[split - 1] === "?" ? text.slice(0, split) : "";
  return <div className={compact ? styles.preview : styles.reply}>
    {heading && <strong>{heading}</strong>}
    {code && <a href={photo} target="_blank" rel="noopener noreferrer" title="Ampliar la foto del producto">
      {/* The catalogue route already serves a bounded JPEG. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photo} alt={"Foto del producto " + code} width={compact ? 104 : 260} height={compact ? 104 : 260}
        onError={event => { event.currentTarget.hidden = true; onUnavailable?.(); }} />
    </a>}
    <span>{heading ? text.slice(split + 1) : text}{children}</span>
  </div>;
}
