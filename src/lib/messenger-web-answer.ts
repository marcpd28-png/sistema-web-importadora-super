import { catalogRequest, matchesFilter, searchLink } from "./astra-catalog-search";
import { attachmentInquiry, greetingInquiry } from "./messenger-inquiry";
import { identities, currentOptions } from "./astra-catalog-retrieval";
import { isAdultAssistantProduct } from "./shop-assistant";
import { answerWebAssistant } from "./web-assistant";
import { normalizeRequest } from "./astra-sales-context";
import { catalogPortalUrl } from "./web-assistant-shortcuts";
import type { ShopAssistantReply } from "./shop-assistant-types";

const notices: Record<string,string> = {
  [greetingInquiry]: "¡Hola! Ya estás en el chat de ventas de Importaciones Super. ¿Qué producto o consulta tienes?",
  [attachmentInquiry]: "Vi que enviaste un archivo en Messenger. Para confirmar el modelo, dime el código del producto o adjunta aquí la foto de su etiqueta.",
  "Ayuda de posventa": "Vi que necesitas ayuda con una compra. Cuéntanos qué ocurrió para que un asesor revise tu caso.",
  "Hablar con un asesor": "Ya estás en el chat de ventas. Cuéntanos en qué necesitas ayuda y el equipo podrá atenderte aquí.",
  "Consulta sobre pagos": "Vi que consultaste por un pago. Indica aquí el número de pedido para que el equipo revise su estado.",
  "Métodos de envío": "Hacemos delivery en Lima y envíos a provincia. Indícanos tu distrito o ciudad para consultar la cobertura y el costo.",
  "¿Hacen envíos a provincia?": "Sí, hacemos envíos a provincia por Shalom. Indícanos tu ciudad para revisar la entrega.",
};

export async function messengerWebAnswer(question: string): Promise<ShopAssistantReply> {
  if (Object.hasOwn(notices,question)) return {text:notices[question]};
  const scope = catalogRequest(normalizeRequest(question));
  if (scope?.filter || scope?.general || question==="Ver catálogo") {
    const filter=scope?.filter;
    const max=scope?.max;
    const candidates=(await identities()).filter(p=>p.isVisible && p.stockUnits>0 && Number(p.unitPrice)>1 &&
      !isAdultAssistantProduct(p) && (!filter || matchesFilter(p,filter)) && (!max || Number(p.unitPrice)<=max))
      .sort((a,b)=>Number(a.unitPrice)-Number(b.unitPrice) || a.code.localeCompare(b.code));
    const products=(await currentOptions(candidates.slice(0,24))).filter(p=>p.unitPriceValue>1 &&
      (!max || p.unitPriceValue<=max) && (!filter || matchesFilter(p,filter))).slice(0,5);
    const topic=filter==="parlante" ? "parlantes" : filter;
    const intro="Vi que pediste el catálogo"+(topic ? " de "+topic : "")+(max ? " hasta S/ "+max : "")+" en Messenger.";
    return {text:intro+" "+(products.length ? "Estas son las opciones disponibles." :
      "Por ahora no encontré modelos disponibles para esa consulta."),products,
      quickActions:[{label:"Ver catálogo completo",href:catalogPortalUrl+(filter ? searchLink(filter,max) || "" : "")}]};
  }
  const {reply:response}=await answerWebAssistant({message:question},[]);
  return {...response,text:response.text?.trim() || (response.products?.length ? "Estos son los modelos que encontré para tu consulta de Messenger." :
    "Recibí tu consulta de Messenger. ¿Puedes indicarme el modelo o un detalle más para confirmarlo?")};
}
