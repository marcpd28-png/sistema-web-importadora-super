"use client";

import { useEffect, useRef, useState } from "react";
import { useChatPhoto } from "@/components/use-chat-photo";

export function ChatThumbnail({ url, alt, recent = false }: { url: string; alt: string; recent?: boolean }) {
  const image = useRef<HTMLImageElement>(null);
  const [visible, setVisible] = useState(false);
  const privateImage = (url.startsWith("/api/admin/social/") && url.includes("/attachments/")) ||
    /^\/api\/admin\/messages\/[^/]+\/media$/.test(url);
  const preview = privateImage ? `${url}${url.includes("?") ? "&" : "?"}preview=1` : url;
  const { source, onError } = useChatPhoto(preview);

  useEffect(() => {
    const element = image.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      if (source) element.src = source;
      return;
    }
    // Observe inside the scroller. Native lazy loading alone may start several
    // screens of large downloads before a newly opened chat scrolls to its end.
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        setVisible(true);
      }
    }, { root: element.closest(".chat-messages"), rootMargin: "320px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [source]);

  // A busy preview service must not trigger an immediate storm of originals.
  if (!source) return <small className="message-thumbnail-error">Ver imagen original</small>;
  // Authenticated URLs must retain the browser session.
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={image} src={visible ? source : undefined} alt={alt} width={320} height={240}
    style={{ objectFit: "contain" }} loading="lazy" decoding="async" fetchPriority={recent ? "auto" : "low"}
    onError={onError} />;
}

export function SocialImageAttachment({ url, name, recent, className }: { url: string; name: string | null; recent: boolean; className: string }) {
  return <a href={url} target="_blank" rel="noopener noreferrer" className={className}>
    <ChatThumbnail key={url} url={url} alt={name || "Imagen adjunta"} recent={recent} />
  </a>;
}
