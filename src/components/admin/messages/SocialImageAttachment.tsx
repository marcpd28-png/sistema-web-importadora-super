"use client";

import { useState } from "react";

export function SocialImageAttachment({ url, name, recent, className }: { url: string; name: string | null; recent: boolean; className: string }) {
  const [failedPreview, setFailedPreview] = useState<string | null>(null);
  const privateImage = url.startsWith("/api/admin/social/") && url.includes("/attachments/");
  const preview = privateImage && failedPreview !== url ? `${url}${url.includes("?") ? "&" : "?"}preview=1` : url;
  return <a href={url} target="_blank" rel="noopener noreferrer" className={className}>
    {/* Private previews authenticate through the message center; clicking opens the original. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={preview} alt={name || "Imagen adjunta"} width={320} height={240} style={{ objectFit: "contain" }} loading={recent ? "eager" : "lazy"} decoding="async" onError={() => { if (preview !== url) setFailedPreview(url); }} />
  </a>;
}
