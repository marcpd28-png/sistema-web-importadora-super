import type { Viewport } from "next";
import { getStoreSettings } from "@/lib/store";
import { AssistantWorkspace } from "./assistant-workspace";
import { CartStoreBootstrap } from "./cart-store-bootstrap";

export const assistantViewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: "#008069",
};

export async function AssistantStorefront({ initialCatalog = false }: { initialCatalog?: boolean }) {
  const settings = await getStoreSettings();
  return <>
    <CartStoreBootstrap />
    <AssistantWorkspace businessName={settings.businessName} currencySymbol={settings.currencySymbol} initialCatalog={initialCatalog} />
  </>;
}
