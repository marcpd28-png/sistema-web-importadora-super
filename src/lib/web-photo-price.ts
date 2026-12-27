import type { Evidence, Policy } from "./astra-policy";
import { matchRule } from "./astra-training";
import type { Turn } from "./whatsapp-draft";
import { validCustomer } from "./astra-conversation";
import { isGreeting, normalizeRequest, inquiryDigest, plainCustomer, priceRequest, protectedInquiry, windowMs } from "./astra-sales-context";
import { protectedPhoto, supportThread } from "./astra-photo-guide";

// A single shop photo and a price question, in either order. Never infer
// which attachment a customer meant when more than one is pending.
export function webPhotoPrice(turns:Turn[],since:Date) {
  const [a,b,c]=turns;
  if(!a || !b || !validCustomer(a) || !validCustomer(b) || b.createdAt<since ||
     +a.createdAt<+b.createdAt || +a.createdAt- +b.createdAt>=120000 ||
     (c?.direction==="INBOUND" && +a.createdAt- +c.createdAt<180000) || supportThread(turns))return;
  const image=a.media?a:b, text=a.media?b:a;
  if(image.media?.kind!=="image" || image.media.id!==image.id || !/^shop:photo-[a-f0-9]{64}:0$/.test(image.id) ||
     plainCustomer(image).trim() || text.messageType!=="TEXT" || text.media || !/^shop:[a-z0-9_-]+:0$/i.test(text.id) ||
     priceRequest(text.content)!=="precio" || turns.slice(0,8).some(t=>+a.createdAt- +t.createdAt<windowMs &&
     (protectedPhoto(t.content) || protectedInquiry(t.content) || (t.senderType==="AGENT" && !t.astraReply))))return;
  return {image,text};
}

// A dispenser isn't necessarily an ice maker. Never quote a different appliance.
export const iceDispenserQuestion =
  "¿Buscas un dispensador que sirva hielo o una máquina que fabrique los cubitos? Así te cotizo el equipo correcto.";
export function isIceDispenser(q: string) {
  return /^(?:(?:deseo|quisiera|quiero) (?:saber )?)?(?:(?:el )?(?:precio|costo|cuanto cuesta|tienen|tienes|busco) )?(?:(?:de|del) )?(?:(?:la|el|una|un) )?(?:maquina )?dispensador(?:a|es|as)? de hielo$/.test(q);
}

export const unclearPhotoReasons = new Set([
  "Análisis visual no disponible", "Foto sin coincidencia única", "Foto no legible",
  "Categoría visible en la captura, modelo por verificar", "Adjunto no disponible o de más de 12 MB",
]);

// Only a clarification, never a product match. A text-only draft can omit
// preceding attachments from its digest, so retain the full group for the
// transactional check and for excluding receipts on any of the photos.
export function webPhotoQuestion(turns:Turn[], since:Date, ev:Evidence, p:Policy, now=Date.now()) {
  const last=turns[0];
  if (!last || last.media || !p.enabled || !p.images || !p.matchPhoto || !p.interpretNames ||
      !p.history || p.training?.behavior?.clarification==="review" || supportThread(turns) ||
      ev.resolution || ev.sequence || ev.mediaQuote || ev.photoGuide || ev.recognized || ev.products.length ||
      (ev.medium && (ev.medium!=="image" || ev.writer!=="Solicitud de aclaración" || !unclearPhotoReasons.has(ev.reason))) ||
      ev.catalogRequested || ev.bundle?.lines.length || ev.bundle?.topics.length ||
      now- +last.createdAt<5000 || now- +last.createdAt>=120000 ||
      inquiryDigest(turns,p.history,ev)!==ev.batchDigest) return;
  const group:Turn[]=[];
  let images=0, asked=false, ice=false;
  for (const t of turns) {
    if (+last.createdAt- +t.createdAt>=windowMs || t.direction!=="INBOUND") break;
    if (group.length>=Math.min(p.history+1,8) || !validCustomer(t) || t.createdAt<since ||
        t.createdAt>last.createdAt || t.webOrder || t.unverifiedAttachment ||
        protectedPhoto(t.content) || protectedInquiry(t.content) || matchRule(p,t.content)) return;
    if (t.media) {
      if (t.media.kind!=="image" || t.media.id!==t.id || !/^shop:photo-[a-f0-9]{64}:0$/.test(t.id) ||
          t.content!=="Foto de producto" || ++images>3) return;
    } else {
      if (t.messageType!=="TEXT" || !/^shop:[a-z0-9_-]+:0$/i.test(t.id) ||
          !/^[\p{L}\s¿?¡!.,]{1,120}$/u.test(t.content)) return;
      const q=normalizeRequest(t.content);
      if (isIceDispenser(q)) ice=true;
      else if (priceRequest(t.content)==="precio" ||
          /^(?:tendras|tiene[ns]?|hay stock|stock|disponibilidad|estan disponibles|lo tienen|cuanto cuestan|(?:tienes|tienen|hay) (?:los |estos |ambos )?(?:dos |dias )?(?:productos|probuctos|modelos))$/.test(q)) asked=true;
      else if (!isGreeting(q)) return;
    }
    group.push(t);
  }
  if (group.length>p.history || !images || !(asked || ice) || isGreeting(normalizeRequest(last.content))) return;
  const text=images>1
    ? "Recibí tus fotos. ¿Me indicas el modelo o código de cada producto en el mismo orden para revisar precios y disponibilidad?"
    : ice ? "Para cotizar el dispensador de hielo de la foto, ¿qué marca o modelo aparece en la etiqueta?"
    : "Recibí tu foto. ¿Qué marca o código aparece en la etiqueta? Así reviso el precio y la disponibilidad.";
  const prior=turns[group.length];
  if (prior && +last.createdAt- +prior.createdAt<windowMs &&
      (prior.senderType==="AGENT" || prior.content===text || protectedPhoto(prior.content) || protectedInquiry(prior.content))) return;
  return {text,group};
}
