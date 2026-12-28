import { catalogDraft, salesChannelMessage, webFirstName } from "./web-assistant-shortcuts";
import { isGreeting, normalizeRequest, protectedInquiry } from "./astra-sales-context";
import { photoIntent, photoSubject } from "./astra-photo-request";
import { isStoreHoursQuestion } from "./store-hours";
import type { SocialConversation, SocialMessage } from "./social-inbox";

export const messengerLink = "https://tiendavirtualsuper.com/asistente#messenger=";
export const greetingInquiry = "Continuar mi consulta de Messenger";
export const attachmentInquiry = "Consulta sobre un archivo enviado en Messenger";

export function messengerFirstName(contact: SocialConversation["contact"]) {
  for (const value of [contact?.firstName, contact?.fullName]) {
    const name = webFirstName(value ?? "");
    if (name && name.toLocaleLowerCase("es") !== "cliente") return name;
  }
  return "";
}

export function greetMessengerReply(text: string, firstName: string) {
  if (!firstName) return text;
  return `¡Hola, ${firstName}! ${text.replace(/^¡Hola!\s*/u, "")}`;
}

function publicQuestion(text: string) {
  const link = salesChannelMessage(false, text).split("\n").at(-1);
  return link && catalogDraft(new URL(link).hash);
}

function followup(text: string) {
  const words = normalizeRequest(text).replace(/^(?:si |ok |bueno )/,"").replace(/ (?:porfa|por favor)$/,"");
  return /^(?:y )?(?:(?:me )?(?:pasas|mandas|envias|compartes) )?(?:(?:el|su|tu) )?catalogo(?: por favor)?$/.test(words)
    || /^(?:y )?(?:su |el )?(?:precio|presio|stock|cuanto cuesta|cuanto esta|lo tienen|tienen|disponible|hay fotos|fotos)$/.test(words)
    || (photoIntent(text) === "request" && !photoSubject(text))
    || /^[¿?]+$/.test(text.trim());
}

// History is newest first and belongs to the same Messenger inbox. Consult
// only messages preceding this event, even if two replies are processed out of order.
export function messengerInquiry(messages: SocialMessage[], id: string, historyLimit: number, verifiedCode?: string) {
  const index = messages.findIndex(m => m.id === id);
  const event = messages[index];
  if (!event || event.messageType !== "incoming" || event.deletedAt || event.systemEvent) return;
  let raw = event.text?.trim() || "";
  if (verifiedCode) {
    const query = normalizeRequest(raw);
    const photos = photoIntent(raw);
    const intent = photos === "request" ? "Fotos" : /\bstock\b/.test(query) ? "Stock" : "Precio";
    return intent + " de " + verifiedCode + (photos === "avoid" ? " sin fotos" : "");
  }
  const budget = /^(?:y )?(?:hasta|maximo|menos de) (?:s )?([1-9]\d{0,4})(?: soles)?$/.exec(normalizeRequest(raw));
  if (followup(raw) || budget) {
    const prior = messages.slice(index + 1, index + 1 + historyLimit).find(m =>
      m.contactInboxId === event.contactInboxId && !m.deletedAt && !m.systemEvent && !m.sendError &&
      m.messageType === "incoming" && m.text?.trim() &&
      Date.parse(event.createdAt) - Date.parse(m.createdAt) < 86400000 &&
      !followup(m.text) && !isGreeting(normalizeRequest(m.text)));
    if (prior?.text && !protectedInquiry(prior.text)) {
      const topic = publicQuestion(prior.text) ?? catalogDraft("#consulta=sku-" + prior.text.trim().toUpperCase());
      if (topic && topic !== "Ver catálogo") {
        if (budget && topic.startsWith("Catálogo de ")) return topic.replace(/ hasta \d+ soles$/,"")+" hasta "+budget[1]+" soles";
        if (/catalogo/.test(normalizeRequest(raw))) return topic;
        const product = /^(?:Catálogo|Precio) de(?:l)? (.+)$/.exec(topic)?.[1];
        if (product && photoIntent(raw) === "request") return "Fotos de " + product;
        if (product && !/^[¿?]+$/.test(raw)) return raw.replace(/[?!.]+$/, "") + " de " + product;
        return topic;
      }
      if (commercialQuestion(prior.text)) raw += " sobre " + prior.text.trim();
    }
  }
  const q = normalizeRequest(raw);
  if (isStoreHoursQuestion(q)) return "Horario de atención";
  if (/\b(?:reclamo|garantia|devolucion|reembolso)\b/.test(q)) return "Ayuda de posventa";
  if (/\b(?:asesora?|humano|persona)\b/.test(q)) return "Hablar con un asesor";
  if (/\b(?:pago|pague|voucher|comprobante|deposito|yape|transferencia)\b/.test(q)) return "Consulta sobre pagos";
  // Preserve a complete question so the web resolver receives the model and
  // details such as requested photos, color or budget.
  if (!followup(raw) && commercialQuestion(raw)) return raw;
  const recognized = publicQuestion(raw);
  if (recognized) return recognized;
  if (/\b(?:envios?|delivery|entregas?|despachos?)\b/.test(q)) return "Métodos de envío";
  return event.attachments?.length ? attachmentInquiry : greetingInquiry;
}

function commercialQuestion(raw: string) {
  return raw.length <= 220 && !protectedInquiry(raw) && !/[@<>:/\n]|(?:\d[\s.-]*){7}|\b(?:mi nombre|me llamo|vivo en|direccion|dirección|mi correo|mi telefono|mi teléfono)\b/i.test(raw)
    && /\b(?:catalogos?|parlantes?|productos?|precios?|presio|cuestan?|stock|tien[es]+|venden|busco|modelos?|caracteristicas|especificaciones|funciona|sirve|compatib[a-z]*|fotos?|imagenes|envios?|comprar|cotiz[a-z]*|necesito|quiero|disponib[a-z]*)\b/.test(normalizeRequest(raw));
}
