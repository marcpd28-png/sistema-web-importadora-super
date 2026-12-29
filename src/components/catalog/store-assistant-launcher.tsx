"use client";

import Link from "next/link";
import { storeChatHref } from "./cart-events";
import { useCartStore } from "./cart-store";

export function WhatsAppIcon({ size = 30 }: { size?: number }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path fillRule="evenodd" d="M12.05 0a11.9 11.9 0 0 0-10.3 17.85L0 24l6.32-1.66A11.9 11.9 0 1 0 12.05 0Zm0 2a9.9 9.9 0 1 1-5.08 18.4l-.36-.21-3.75.98 1-3.65-.24-.38A9.9 9.9 0 0 1 12.05 2Z"/>
      <path d="M8.14 6.45c-.3 0-.62.1-.9.4-.4.42-1.18 1.17-1.18 2.64 0 1.48 1.12 2.95 1.28 3.16.16.22 2.18 3.39 5.34 4.62 2.63 1.03 3.32.8 4.01.52.67-.28 1.64-1.09 1.76-2.04.09-.63.1-.89-.16-1.02l-2.71-1.32c-.27-.13-.47-.13-.67.14l-1.12 1.37c-.2.23-.4.25-.7.1a8.26 8.26 0 0 1-4.03-3.52c-.17-.27-.02-.46.16-.64.51-.57 1.02-1.17.84-1.61L9 6.85c-.16-.4-.37-.4-.86-.4Z"/>
    </svg>
  );
}

export function StoreAssistantLauncher({ businessName }: { businessName: string }) {
  const hasItems = useCartStore(state => state.items.length > 0);
  return (
    <Link href={storeChatHref(hasItems)} prefetch={false}
      className="store-side-action store-side-action-assistant"
      aria-label={"Abrir Chat Web de " + businessName} title="Abrir Chat Web">
      <WhatsAppIcon size={24} />
      <span>Chat</span>
    </Link>
  );
}
