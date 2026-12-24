import type { ShopAssistantReply } from "./shop-assistant-types";
import { slugify } from "./utils";

export const catalogPortalUrl = "https://tiendavirtualsuper.com/catalogo";
export const salesChannelUrl = "https://tiendavirtualsuper.com/canal-de-ventas-whatsapp-importaciones-super";
export function salesChannelMessage(reminder: boolean) {
  return (reminder
    ? "Gracias por volver a escribirnos. Te esperamos en el único canal de ventas de Importaciones Super para continuar tu consulta."
    : "¡Hola! Somos Importaciones Super. Actualmente atendemos los pedidos y cotizaciones en nuestro único canal de ventas. Con gusto te ayudamos allí.") +
    "\n" + salesChannelUrl;
}
export const catalogInstructions = "Aquí tienes nuestro catálogo 👇\n" + catalogPortalUrl +
  "\nElige los productos y pulsa «Revisar selección», «Generar mi pedido» y «Enviar pedido y ver QR». Si necesitas un asesor, pídelo en el mismo chat. ¿Qué producto buscas?";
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
