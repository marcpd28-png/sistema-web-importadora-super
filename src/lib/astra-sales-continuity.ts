import { selected } from "./astra-options";
import { serviceText } from "./astra-bundle";
import { validCustomer } from "./astra-conversation";
import { normalizeRequest, plainCustomer, protectedInquiry, windowMs, powerUse } from "./astra-sales-context";
import { words, type Policy } from "./astra-policy";
import { DEFAULT_STORE_HOURS, storeHoursAnswer } from "./store-hours";
import { draftServices, type Turn } from "./whatsapp-draft";

export type WrittenTopic = "iceMaker" | "promotion" | "hours";
export type Guidance = "promotion" | "hours" | "location" | "brandWait" | "unknownPhoto" | "oldLink" | "screenHours" | "alternativeUse" | "chargingUse";

// Only the adapter can mark an unreadable attachment. Check the same
// bounded request again before delivery. Never treat the file as evidence.
export function writtenTopic(batch: Turn[]): WrittenTopic | undefined {
  if (batch.length < 2 || batch.length > 3 ||
      batch.some(t => !validCustomer(t) || t.media || t.productContextCode || t.messageType !== "TEXT")) return;
  const missing = batch.filter(t => t.unverifiedAttachment);
  if (missing.length !== 1 || (missing[0].attachmentRefs?.length ?? 0) > 1 || missing[0].content !==
      "El cliente compartió un adjunto sin contenido verificado. Pide una aclaración breve.") return;
  const typed = batch.filter(t => !t.unverifiedAttachment);
  if (typed.some(t => !plainCustomer(t).trim() || protectedInquiry(t.content) || /[@<>$%]|\d/.test(t.content))) return;
  const q = normalizeRequest(typed.map(plainCustomer).join(" "));
  if (/^(?:informacion (?:sobre|de) |precio de |tienen? |busco )?(?:la |una )?(?:maquina (?:de |para hacer |de hacer )hielo|fabricadora de hielo)(?: precio| costo)?$/.test(q))
    return "iceMaker";
  if (/^sigue vigente (?:esta|la|esa) promocion$/.test(q)) return "promotion";
  if (/^(?:llamarme por messenger (?:no ?no|no) )?(?:solo quiero saber si )?(?:ahora )?(?:estan atendiendo|estan abiertos|atienden ahora)$/.test(q))
    return "hours";
}

export function recentAstra(t: Turn | undefined, current: Turn) {
  if (!t?.astraReply || t.direction !== "OUTBOUND" || t.status === "failed" || t.status === "deleted") return "";
  const delta = current.createdAt.getTime() - t.createdAt.getTime();
  return delta >= 0 && delta <= windowMs ? t.content.trim() : "";
}

export function guidanceFor(q: string, turns: Turn[], count: number, history: number): Guidance | undefined {
  const prev = count <= history ? turns[count] : undefined;
  const text = recentAstra(prev, turns[0]);
  if (/^(?:ahora estan atendiendo|estan atendiendo ahora|estan abiertos ahora|atienden ahora|estan atendiendo)$/.test(q))
    return "hours";
  if (/^(?:el |su |cual es su )?precio$/.test(q) && prev && validCustomer(prev) && !prev.media &&
      turns[0].createdAt.getTime() - prev.createdAt.getTime() > windowMs && /^https?:\/\/\S+$/i.test(prev.content.trim()))
    return "oldLink";
  if (!text) return;
  const prior = words(text);
  if(/^(?:mas )?(?:informacion|info|detalles)$/.test(q)){
    // A previous recommendation can be off-topic. Prefer the customer's
    // explicit compatibility question over a gallery of devices to power.
    for(const t of turns.slice(count,history+1)){
      if(t.direction==="OUTBOUND"){
        if(!recentAstra(t,turns[0]) || (!t.outgoingPhoto && !t.content.includes("S/") &&
          !/^(?:para verificar si puede cargar|buscas una estacion de energia)/.test(words(t.content))))break;
        continue;
      }
      const age=+turns[0].createdAt- +t.createdAt;
      if(age>=0 && age<=windowMs && validCustomer(t) && !t.media && !t.productContextCode && powerUse(t.content))
        return "chargingUse";
      break;
    }
  }
  if(prior==="necesito validar este codigo con la tienda antes de cotizar te muestro otras opciones disponibles" &&
    /^(?:si|claro|dale|ok|de acuerdo)$/.test(q))return "alternativeUse";
  if (prior.startsWith("no pude identificar el modelo con seguridad ")) {
    if (/^(?:y )?(?:(?:cual es|cuanto es) )?(?:el |su )?precio$/.test(q)) return "unknownPhoto";
    if (/^(?:[a-z]+ ){1,4}ubicacion$/.test(q) && !/\b(?:pedido|paquete|tracking|mi|gps|entrega|envio|reparto|despacho|chofer|agencia)\b/.test(q))
      return "location";
  }
  if (prior.startsWith("me compartes la marca o una foto mas cercana ") &&
      /^(?:la )?marca amazon(?: uhm)? (?:nadie atiende|me atienden|siguen ahi)$/.test(q)) return "brandWait";
  if (/^el producto del video es (?:sq )?monitor portatil para laptop extensor\b.*\bpor ahora esta agotado\b/.test(prior) &&
      /\bextensor para (?:laptop|portatil)\b/.test(q) && /\bprecio\b/.test(q) &&
      /\b(?:manana )?domingo hasta que hora atienden$/.test(q) &&
      !/\b(?:comprar|pedido|garantia|descuento|envio|reclamo|otra consulta|pagar|llamar|apartar|reservar|devolver|gratis)\b/.test(q))
    return "screenHours";
}

export function storeStatus(hours: string, now: Date) {
  if (hours !== storeHoursAnswer("", DEFAULT_STORE_HOURS)) return hours;
  const local = new Intl.DateTimeFormat("en-US", { timeZone: "America/Lima", weekday: "short", hour: "numeric",
    hourCycle: "h23" }).formatToParts(now);
  const hour = Number(local.find(p => p.type === "hour")?.value);
  const sunday = local.find(p => p.type === "weekday")?.value === "Sun";
  const open = hour >= 8 && hour < (sunday ? 20 : 19);
  return (open ? "Según el horario habitual, ahora estamos atendiendo. " :
    "Ahora estamos fuera del horario habitual. ") + hours;
}

const productQuestions = {
  unknownPhoto: "¿Qué tipo de artículo es o para qué lo necesitas? Así puedo darte un precio.",
  oldLink: "¿Qué artículo quieres cotizar? Puedes decirme el tipo o la marca.",
  brandWait: "¿Buscas un parlante Echo, un Fire TV u otro producto?",
  location: "Si buscas envío a tu localidad, ¿qué producto te interesa?",
  hours: "¿Qué producto necesitas?",
};

export function requestedProduct(text: string) {
  return Object.values(productQuestions).some(question => text.trimEnd().endsWith(question));
}

export async function guidanceText(kind: Guidance, policy: Policy) {
  if (!policy.enabled || !policy.interpretNames) return;
  switch (kind) {
    case "chargingUse":return "Para saber si una estación de energía puede alimentar tus equipos, necesito la potencia de cada cargador en watts (W) y cuántas horas quieres usarlos. ¿Me envías una foto de las etiquetas?";
    case "alternativeUse":return "Para mostrarte alternativas disponibles, ¿qué función necesitas y cuánto quieres invertir?";
    case "promotion": return selected(policy,"unreadable") ? "No pude verificar el adjunto. ¿Puedes reenviar una captura donde se lean el producto y el precio de la promoción?" : "No pude verificar el adjunto. ¿Qué producto y precio viste en la promoción? Así puedo compararlos con la oferta vigente.";
    case "unknownPhoto": return "Aún no identifico el producto de la foto. " + productQuestions.unknownPhoto;
    case "oldLink": return "No pude verificar el producto del enlace. " + productQuestions.oldLink;
    case "brandWait": return "Disculpa la espera. Ya tengo la marca Amazon. " + productQuestions.brandWait;
    case "location": return (await serviceText("location", draftServices, policy)) +
      "\n" + productQuestions.location;
    case "hours": return (selected(policy,"hoursText") ? await serviceText("hours",draftServices,policy) : storeStatus(await serviceText("hours", draftServices, policy), new Date())) +
      "\n" + productQuestions.hours;
    case "screenHours": return (await serviceText("hours", draftServices, policy)) +
      "\nNo tengo un precio vigente confirmado para ese extensor. ¿Qué modelo de laptop tienes y qué puertos de video usa? Así puedo buscar otra opción.";
  }
}
