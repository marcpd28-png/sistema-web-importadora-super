"use client";

import { useState } from "react";
import { chatPhotoFallback } from "@/lib/telegram-product-image";

export function useChatPhoto(url: string | null | undefined) {
  const [retry, setRetry] = useState<{ url: string; source: string | null }>();
  const source = retry && retry.url === url ? retry.source : url;
  function onError() {
    if (url && source) setRetry({ url, source: chatPhotoFallback(source) });
  }
  return { source, onError };
}
