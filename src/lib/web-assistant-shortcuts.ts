import type { ShopAssistantReply } from "./shop-assistant-types";
import { slugify } from "./utils";

export const catalogPortalUrl = "https://tiendavirtualsuper.com/catalogo";
export const catalogInstructions = "Aquí tienes nuestro catálogo 👇\n" + catalogPortalUrl +
  "\nSelecciona los productos que te gusten, pulsa «Revisar selección» y luego «Generar mi pedido». Revisa el total y pulsa «Enviar pedido». Un asesor te atenderá en ese mismo chat del catálogo.";
export const webPrompts = ["Ver catálogo", "Métodos de envío", "Hablar con un asesor"] as const;

// Only match a complete menu request. A catalog search with a product or a
// shipping question with a destination goes through the regular conversation.
export function webShortcutReply(message: string, advisorUrl: string): ShopAssistantReply | null {
  switch (slugify(message)) {
    case "catalogo":
    case "ver-catalogo":
    case "ver-catalogos":
    case "ver-todos-los-productos":
      return {
        text: catalogInstructions,
        quickActions: [
          { label: "Ver catálogo", href: catalogPortalUrl },
        ],
        meta: { intent: "web-catalog" },
      };
    case "metodo-de-envio":
    case "metodos-de-envio":
    case "formas-de-envio":
      return {
        text: "Hacemos delivery en Lima y envíos a todo el Perú. Para confirmar la cobertura y el costo antes de pagar, envíale tu distrito o ciudad a un asesor.",
        quickActions: [{ label: "Consultar envío en Messenger", href: advisorUrl }],
        meta: { intent: "web-shipping" },
      };
    case "asesor":
    case "asesora":
    case "quiero-un-asesor":
    case "necesito-un-asesor":
    case "quiero-hablar-con-un-asesor":
    case "hablar-con-un-asesor":
    case "hablar-con-una-asesora":
    case "hablar-con-una-asesor":
    case "hablar-con-asesor":
      return {
        text: "Toca el botón para escribirle a un asesor por Messenger. Si ya elegiste un producto, indícale el código y cuántas unidades necesitas.",
        quickActions: [{ label: "Abrir Messenger", href: advisorUrl }],
        meta: { intent: "web-advisor" },
      };
    default:
      return null;
  }
}
