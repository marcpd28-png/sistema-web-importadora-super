import { createHash } from "node:crypto";
import { modelCandidates, modelInquiry } from "./astra-model-inquiry";
import { selected } from "./astra-options";
import { channels, words, type AstraChannel, type Policy } from "./astra-policy";
import { protectedPhoto } from "./astra-photo-guide";
import { tokens, type QualityTurn } from "./astra-quality";
import { resolveProductBrand } from "./product-discovery";

export const lessonChannels = channels.map(channel => "ASTRA_" + channel);
export const lessonChannel = (stored:string) => channels.find(c => stored === "ASTRA_" + c);
export const fingerprint = (data:Buffer|string) => createHash("sha256").update(data).digest("hex");
export const photoKey = (channel:AstraChannel, hash:string) => "astra:" + channel + ":photo:" + hash;
export type LessonRef = { id:string; channel:AstraChannel; key:string; productId:string; code:string; name:string };

export function learnable(text:string) {
  const query = modelInquiry(text.trim());
  if (!query?.noun || query.quantity || protectedPhoto(text) || query.terms.length > 5 ||
      /(?:\d[ .\-]*){6}|[^\p{L}\d ¿?¡!\-]/u.test(text.trim()) ||
      /\b(?:av|avenida|jr|jiron|calle|urb|direccion|correo|telefono|whatsapp|celular|dni|ruc|soy|llamo|envios?|pague|pagar|comprar|repuesto|precio de envio|envia|quiero pagar|domicilio)\b/.test(words(text))) return;
  if (query.terms.some(t=>/^\d+$/.test(t) && !/^(?:ultra|max|pro|plus|mini|lite|standard|premium)$/.test(query.terms[query.terms.indexOf(t)+1]))) return;
  return query;
}

export function learningEnabled(p:Policy, image=false) {
  return p.enabled && p.corrections && p.interpretNames && !selected(p,"literal") &&
    p.training?.behavior?.clarification !== "review" && (!image || (p.images && p.matchPhoto));
}

export function lessonKey(channel:AstraChannel,text:string,policy?:Policy) {
  if (policy && !learningEnabled(policy)) return;
  const q = learnable(text);
  if (q) return "astra:" + channel + ":model:" + fingerprint([q.noun,...q.terms].join(" "));
}

type Identity = Parameters<typeof modelCandidates>[1][number];
export function eligibleLesson(text:string, item:Identity, catalog:Identity[]) {
  const q=learnable(text);
  if (!q || catalog.some(r=>r.code!==item.code && q.terms.includes(words(r.code)))) return false;
  const candidates=modelCandidates(q,catalog,true);
  if (candidates.length) return candidates.some(r=>r.code===item.code);
  // An adviser can resolve an unrecognised brand spelling. Require the full
  // model and edition to agree, and never reinterpret a different known brand.
  const [typo,...terms]=q.terms;
  if (!/^[a-z]{5,}$/.test(typo) || !terms.length || !terms.some(t=>/\d/.test(t))) return false;
  const maker=words(resolveProductBrand(item) || "") ||
    words(item.name).split(" ").find(token=>token.length>=5 && token.startsWith(typo.slice(0,3))) || "";
  if (!maker || maker.slice(0,3)!==typo.slice(0,3) || Math.abs(typo.length-maker.length)>2 ||
      catalog.some(r=>words(resolveProductBrand(r) || "")===typo)) return false;
  const verified=modelCandidates({...q,terms:[maker,...terms]},catalog,false);
  return verified.length===1 && verified[0].code===item.code;
}

export function detectLesson(turns:QualityTurn[],id:string,catalog:Set<string>,signal?:string|null) {
  const pos=turns.findIndex(t=>t.id===id);
  const first=turns[pos];
  if (!first || first.role!=="customer") return;
  const photo=first.imageId;
  if (photo) {
    if (!/^(?:(?:foto|imagen)(?: de producto)?|precio|cuanto cuesta|stock|disponible|lo tienen)?$/.test(words(first.content)) ||
        turns.slice(Math.max(0,pos-6),pos+1).some(t=>+first.createdAt- +t.createdAt<=1800000 &&
          (protectedPhoto(t.content) || /\b(?:pague|compre|reembolso|problema|no funciona|defectuoso)\b/.test(words(t.content))))) return;
  } else if (!learnable(first.content)) return;
  const agents=new Set<string>(),bots=new Set<string>();
  let unclear=signal==="context" || signal==="product", answered=false;
  for(const t of turns.slice(pos+1)) {
    if (+t.createdAt- +first.createdAt>900000) break;
    const text=words(t.content);
    if (t.role==="customer") {
      if (t.imageId || !/^(?:si|claro|dale|precio|cuanto cuesta|(?:\d+|una?) unidad(?:es)?|foto de producto)$/.test(text)) break;
      continue;
    }
    if (/\b(?:agotad[oa]s?|alternativas?|sin stock|en su lugar|reemplazo)\b/.test(text)) return;
    if (t.role==="bot") {
      answered=true;
      if (/\b(?:que producto|que modelo|buscas un producto|no puedo confirmar|no pude|no logro|no encontre|no identifi|codigo exacto|foto de la etiqueta|me confirmas|me compartes|que version)\w*\b/.test(text)) unclear=true;
    }
    for (const code of tokens(t.content)) if (catalog.has(code)) (t.role==="agent"?agents:bots).add(code);
  }
  const suggestion=agents.size===1 ? [...agents][0] : null;
  if (answered && !unclear && (!suggestion || bots.has(suggestion))) return;
  return {original:photo?"Foto de producto":first.content.trim(),imageId:photo,suggestion,
    reason:photo?"photo":suggestion?"advisor":answered?"context":"unanswered"};
}
