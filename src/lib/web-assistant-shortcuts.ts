import { shalomTransferOffer } from "./delivery-quote";
import type { ShopAssistantReply } from "./shop-assistant-types";
import { slugify } from "./utils";
import { catalogRequest, catalogFilter } from "./astra-catalog-search";

export const webBotName = "Super Bot 🦁";

export const shippingPaymentMenu = {
  label: "Envíos y pagos",
  intent: "web-shipping-payment",
  text: [
    "🛵 Motorizado en Lima y Callao.",
    "📦 Lima y provincias. " + shalomTransferOffer + " Pagas el flete al recoger.",
    "🏬 Recoge en tienda o envía a tu motorizado.",
    "💳 Yape o Plin con el QR. Confirma el total antes de pagar.",
  ].join("\n"),
} as const;

export function isShippingPaymentMenu(text: string) {
  return slugify(text) === "envios-y-pagos";
}

// Only use an inbox name when its suffix belongs to this conversation.
// The browser profile may belong to a different person or a different chat.
export function webFirstName(name: string, code?: string) {
  const suffix = code ? " · " + code : "";
  if (suffix && !name.endsWith(suffix)) return "";
  const first = name.slice(0, name.length - suffix.length).trim().split(/\s+/)[0];
  if (!/^\p{L}[\p{L}\p{M}’'.-]{0,49}$/u.test(first)) return "";
  const word = first === first.toLocaleUpperCase("es") ? first.toLocaleLowerCase("es") : first;
  return word.charAt(0).toLocaleUpperCase("es") + word.slice(1);
}

export function webWelcome(firstName: string) {
  return (firstName ? "¡Hola, " + firstName + "! " : "¡Hola! ") +
    "¡Bienvenido a Importaciones Super 🦁! ¿Qué producto estás buscando?";
}

export function visibleWebMessages<T extends { text: string; meta?: { intent?: string | null } }>(messages: readonly T[]) {
  return messages.filter(message => message.meta?.intent !== "web-contact");
}

export const catalogPortalUrl = "https://tiendavirtualsuper.com/catalogo";
export const salesChannelUrl = "https://tiendavirtualsuper.com/canal-de-ventas-whatsapp-importaciones-super";
export const salesDraftUrl = "https://tiendavirtualsuper.com/asistente#consulta=";
const commonQuestions = new Map([
  ["hacer-pedido", "Quisiera hacer un pedido"],
  ["robot-eilik", "Precio del robot Eilik"],
  ["robot-emo", "Precio del robot EMO"],
  ["robot-looi", "Precio del robot Looi"],
  ["robot-ebo-se", "Precio del robot Ebo Se"],
  ["horario-tienda", "Horario de atención"],
  ["envio-provincia", "¿Hacen envíos a provincia?"],
  ["ver-catalogo", "Ver catálogo"],
  ["robot-emo-go-home", "Precio del EMO Go Home"],
  ["parlante-boombox-cuatro", "Precio de parlante Boombox 4"],
  ["parlantes-jbl", "Precio de parlantes JBL"],
]);
// The fragment can carry only a fixed question or public family and optional whole-sol limit.
// Never include free-form text, customer identifiers, orders or session IDs.
export function catalogDraft(hash: string) {
  const sku=/^#consulta=sku-([A-Z]{1,4}\d{2,6}(?:-[A-Z]{2,12})?)$/.exec(hash);
  if(sku)return "Precio de "+sku[1];
  if (hash.startsWith("#consulta=")) {
    const fixed=commonQuestions.get(hash.slice("#consulta=".length));
    if (fixed) return fixed;
  }
  const parts = /^#consulta=([a-z]+(?:-[a-z]+){0,3})(?:-([1-9]\d{0,4}))?$/.exec(hash);
  if (!parts) return;
  const filter = catalogFilter(parts[1].replaceAll("-", " "));
  if (!filter) return;
  return "Catálogo de " + filter + (parts[2] ? " hasta " + parts[2] + " soles" : "");
}
function inquiryKey(q:string) {
  if (/^(?:(?:quisiera|deseo|quiero|puedo|como puedo|como) )?(?:hacer (?:mi |un )?pedido|realizar (?:mi |un )?pedido|comprar|pedir|compro|hago (?:mi |un )?pedido)$|^(?:cual es el )?proceso de compra$/.test(q))return "hacer-pedido";
  if (/^(?:que|cuales) (?:son los )?productos (?:ofrecen|tienen|venden|hay)(?: en (?:su |el )?catalogo)?$/.test(q))return "ver-catalogo";
  if (/^(?:(?:asen|hacen|tienen|realizan) envios?|envian) (?:a |para )?(?:provincias?|prinvia|todo (?:el )?peru)$/.test(q))return "envio-provincia";
  const robot=/^(?:(?:cuanto cuesta|tienes?|tienen|precio|presio|busco|quiero|de|del|el|un|robot|mini|inteligente) )*(eilik|eilick|elik|emo|looi|ebo se)(?: (?:precio|presio|stock))?$/.exec(q);
  if(robot)return "robot-"+robot[1].replace(/^(?:eilick|elik)$/,"eilik").replace(" ","-");
  if (/^(?:horario(?: de atencion)?|esta[n]? abiert[oa]s?(?: ahora| hoy)?|(?:hoy|manana) (?:van a )?(?:atender|atienden|abren))$/.test(q)) return "horario-tienda";
  if (/^(?:hacen |realizan )?envios? a (?:provincias?|prinvia)$/.test(q)) return "envio-provincia";
  if (/^(?:(?:presio|precio) (?:de |del )?|el |del )?(?:robot )?emo ?go ?home$/.test(q)) return "robot-emo-go-home";
  if (/^(?:parlante )?(?:jbl )?bo+m ?box ?4(?: pre[cs]io)?$/.test(q)) return "parlante-boombox-cuatro";
  if (/^(?:tienes? |tienen )?(?:parlantes? )?jbl$/.test(q)) return "parlantes-jbl";
  const request = catalogRequest(q);
  if(request?.general)return "ver-catalogo";
  const filter=request?.filter ?? catalogFilter(q.replace(/^(?:(?:q|que|cuanto) cuestan?|pre[cs]ios? de|tienes?|tienen|busco) (?:(?:el|los|la|las) )?/,""));
  if(filter)return filter.replaceAll(" ","-")+(request?.max ? "-"+request.max : "");
}
export function salesChannelMessage(reminder: boolean, inquiry = "", verifiedCode?:string) {
  if(verifiedCode && catalogDraft("#consulta=sku-"+verifiedCode)==="Precio de "+verifiedCode)
    return "Encontré la ficha "+verifiedCode+". Abre el chat de ventas y pulsa Enviar para revisar el precio y el stock actualizados.\n"+salesDraftUrl+"sku-"+verifiedCode;
  if (inquiry && inquiry.length <= 160 && !/[@<>:/]|\d[.,]\d/.test(inquiry)) {
    const q = slugify(inquiry).replaceAll("-"," ")
      .replace(/^(?:hola |buenos dias |buenas tardes |buenas noches |buenas )?(?:queria saber |quisiera saber )?/, "")
      .replace(/ (?:pf|porfa|por favor)$/,"")
      .replace(/ (?:que no me cueste mucho )?(?:algo de|hasta|maximo|de) ([1-9]\d{0,4}) soless?$/, " hasta $1 soles");
    const key=inquiryKey(q);
    if(/^(?:precio|presio|cuanto cuesta|cuanto sale)$/.test(q))
      return "¿Qué producto quieres cotizar? En nuestro chat de ventas puedes enviar una foto, el modelo o el código para revisar el precio.\n"+salesChannelUrl;
    if(key==="hacer-pedido")return "Para comprar, indica el producto, la cantidad y si prefieres recojo o envío. Revisa el total antes de confirmar. ¿Qué producto te interesa? Cuéntanos en el chat de ventas.\n"+salesDraftUrl+key;
    if(key==="envio-provincia")return "Sí, hacemos envíos a provincia por Shalom. 📦 " + shalomTransferOffer + " Pagas el flete al recoger en la agencia. ¿En qué ciudad lo recibirías? Indícala en el chat de ventas.\n"+salesDraftUrl+key;
    if(key==="ver-catalogo")return "Tenemos tecnología, audio, artículos para el hogar y más. Abre el chat de ventas y pulsa Enviar para ver el catálogo con precios. ¿Qué producto buscas?\n"+salesDraftUrl+key;
    if(/^(?:(?:hacen|asen|realizan|tienen) envios?|envian) (?:internacionales?|a (?:otro pais|otros paises|el extranjero)|al extranjero|fuera de(?:l)? peru)$/.test(q))
      return "Tengo confirmados los envíos dentro de Perú. Para otro país, indica el destino y el producto en el chat de ventas para consultar la cobertura.\n"+salesChannelUrl;
    if (key) {
      const draft = catalogDraft("#consulta=" + key);
      if (draft) return "Tu consulta está lista en el chat de ventas de Importaciones Super. Abre el enlace, revisa «" + draft +
        "» y pulsa Enviar para continuar.\n" + salesDraftUrl + key;
    }
  }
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
