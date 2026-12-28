import { catalogDraft, salesChannelMessage, webFirstName } from "./web-assistant-shortcuts";
import { normalizeRequest, protectedInquiry } from "./astra-sales-context";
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
  if (text.startsWith("Vi que ")) return `Hola, ${firstName}, vi que ${text.slice("Vi que ".length)}`;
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
    || /^[¿?]+$/.test(text.trim());
}

// History is newest first and belongs to the same Messenger inbox. Consult
// only messages preceding this event, even if two replies are processed out of order.
export function messengerInquiry(messages: SocialMessage[], id: string, historyLimit: number, verifiedCode?: string) {
  const index = messages.findIndex(m => m.id === id);
  const event = messages[index];
  if (!event || event.messageType !== "incoming" || event.deletedAt || event.systemEvent) return;
  let raw = event.text?.trim() || "";
  if (verifiedCode) return "Precio de " + verifiedCode;
  const budget = /^(?:y )?(?:hasta|maximo|menos de) (?:s )?([1-9]\d{0,4})(?: soles)?$/.exec(normalizeRequest(raw));
  if (followup(raw) || budget) {
    const prior = messages.slice(index + 1, index + 1 + historyLimit).find(m =>
      !m.deletedAt && !m.systemEvent && m.messageType === "incoming" && m.text?.trim() &&
      Date.parse(event.createdAt) - Date.parse(m.createdAt) < 86400000 && !followup(m.text));
    if (prior?.text && !protectedInquiry(prior.text)) {
      const topic = publicQuestion(prior.text);
      if (topic && topic !== "Ver catálogo") {
        if (budget && topic.startsWith("Catálogo de ")) return topic.replace(/ hasta \d+ soles$/,"")+" hasta "+budget[1]+" soles";
        if (/catalogo/.test(normalizeRequest(raw))) return topic;
        if (topic.startsWith("Catálogo de ")) return raw + " de " + topic.slice("Catálogo de ".length);
        return topic;
      }
      if (commercialQuestion(prior.text)) raw += " sobre " + prior.text.trim();
    }
  }
  const recognized = publicQuestion(raw);
  if (recognized) return recognized;
  const q = normalizeRequest(raw);
  if (isStoreHoursQuestion(q)) return "Horario de atención";
  if (/\b(?:reclamo|garantia|devolucion|reembolso)\b/.test(q)) return "Ayuda de posventa";
  if (/\b(?:asesora?|humano|persona)\b/.test(q)) return "Hablar con un asesor";
  if (/\b(?:pago|pague|voucher|comprobante|deposito|yape|transferencia)\b/.test(q)) return "Consulta sobre pagos";
  if (/\b(?:envios?|delivery|entregas?|despachos?)\b/.test(q) && !commercialQuestion(raw)) return "Métodos de envío";
  if (commercialQuestion(raw)) return raw;
  return event.attachments?.length ? attachmentInquiry : greetingInquiry;
}

function commercialQuestion(raw: string) {
  return raw.length <= 220 && !protectedInquiry(raw) && !/[@<>:/\n]|(?:\d[\s.-]*){7}|\b(?:mi nombre|me llamo|vivo en|direccion|dirección|mi correo|mi telefono|mi teléfono)\b/i.test(raw)
    && /\b(?:catalogo|parlantes?|productos?|precio|cuesta|stock|tien[es]+|venden|busco|modelos?|caracteristicas|envios?|comprar|cotiz[a-z]*|necesito|quiero|disponib[a-z]*)\b/.test(normalizeRequest(raw));
}
