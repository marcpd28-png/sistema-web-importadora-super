import type { Metadata, Viewport } from "next";
import { CartStoreBootstrap } from "@/components/catalog/cart-store-bootstrap";
import { AssistantWorkspace } from "@/components/catalog/assistant-workspace";
import { getStoreSettings } from "@/lib/store";

export const dynamic = "force-dynamic";
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#008069",
};
export const metadata: Metadata = { title: "Asistente con IA", description: "Asistente de compra y pedido editable." };

export default async function AssistantPage() {
  const settings = await getStoreSettings();
  return <><CartStoreBootstrap /><AssistantWorkspace businessName={settings.businessName} currencySymbol={settings.currencySymbol} /></>;
}
