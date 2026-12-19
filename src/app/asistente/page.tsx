import type { Metadata } from "next";
import { AssistantStorefront, assistantViewport } from "@/components/catalog/assistant-storefront";

export const dynamic = "force-dynamic";
export const viewport = assistantViewport;
export const metadata: Metadata = {
  title: "Asistente con IA", description: "Asistente de compra y pedido editable.",
  manifest: "/asistente.webmanifest",
  appleWebApp: { capable: true, title: "Chat Super" },
  icons: { apple: "/icon.png", icon: "/icon.png" },
};

export default function AssistantPage() {
  return <AssistantStorefront />;
}
