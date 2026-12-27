"use client";

import { MessageCircle } from "lucide-react";
import { buildPublicWhatsappHref } from "@/lib/utils";

type StoreAssistantLauncherProps = {
  businessName: string;
};

export function StoreAssistantLauncher({ businessName }: StoreAssistantLauncherProps) {
  void businessName;
  return (
      <a
        aria-label="Abrir WhatsApp"
        title="Recibir ayuda para comprar"
        className="store-side-action store-side-action-assistant"
        href={buildPublicWhatsappHref()}
        rel="noreferrer"
        target="_blank"
      >
        <MessageCircle size={18} />
        <span>WhatsApp</span>
      </a>
  );
}
