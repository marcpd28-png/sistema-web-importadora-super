import { singleField } from "./astra-attribute-search";
import { validCustomer } from "./astra-conversation";
import { words, type Policy } from "./astra-policy";
import { offerQuantity } from "./astra-requests";
import { codeOrPhotoQuestion, normalizeRequest, productQuestions, protectedInquiry, windowMs } from "./astra-sales-context";
import { catalogFamilyKey, exactCatalogFamily, matchesCatalogProductFamily } from "./catalog-product-family";
import { oneSpellingEdit, type CatalogIdentity } from "./catalog-query";
import { resolveProductBrand } from "./product-discovery";
import { getPublicProductName } from "./product-name";
import type { Turn } from "./whatsapp-draft";

type Identity = Pick<CatalogIdentity, "code" | "name" | "brand" | "category" | "technicalSpecs">;
export type ModelQuery = { noun: string; terms: string[]; quantity?: number };
const model = /^[a-z]{1,10}\d[a-z0-9]{1,15}$/;
const edition = /^(?:ultra|max|pro|plus|mini|lite|standard|premium)$/;
const units = /\b([1-9]\d{0,2}|una?|uno|dos|tres|cuatro|cinco) (?:unidad(?:es)?|unds?|uds?|piezas?)\b/;
export const variantQuestion = "Hay varias versiones de ese modelo. ¿Qué versión buscas?";

export function modelVariant(reply: string) {
  const value = reply.replace(/^(?:quiero |prefiero |me interesa )?(?:el |la )?(?:de |version )?/, "").replace(/^(\d+) (k|mp)$/, "$1$2");
  if (edition.test(value) || /^[1-9]\d{0,2}(?:k|mp)$/.test(value)) return value;
}

// Keep model and variant tokens intact, independent of the ERP title order.
// Plain prices, quantities, measurements and multi-product requests belong elsewhere.
export function modelInquiry(raw: string): ModelQuery | undefined {
  if (raw.length > 150 || !/\d/.test(raw) || protectedInquiry(raw) || /[<>@:$%+/\n]|\d[.,-]\d|(?:^|\s)[−-]\s*\d/.test(raw)) return;
  let subject = normalizeRequest(raw)
    .replace(/^(?:(?:me |nos )?(?:pueden?|puedes|podrias?|podrian) |quisiera |quiero |necesito |deseo )?/, "")
    .replace(/^(?:(?:cotizar(?:me)?|cotizame|cotiza|cotizacion|precio|precios|cuanto cuesta|cuanto esta|stock|hay|busco|tienes?|tienen|de|del|el|la|los|las) )+/, "")
    .replace(/ (?:precio|cuanto cuesta|en stock|hay stock|disponible)$/, "")
    .replace(/\b(?:de )?([1-9]\d{0,2}) ?(k|mp)\b/g, "$1$2");
  const count = units.exec(subject);
  const quantity = count ? offerQuantity(count[0]) : undefined;
  if (count) {
    if (!quantity || (count.index && !subject.endsWith(count[0]))) return;
    subject = subject.replace(units, "").trim().replace(/^(?:de |del |la |el )+/, "");
  }
  subject = subject.replace(/^una? /, "");
  if (/\b(?:no|ni|y|o|sin|para|compatible|con|versus|vs|otro|otra|alternativas?|envio|por|mayor|pedido|unidad(?:es)?|solo|comprar|fotos?|presupuesto|hasta|incluye)\b/.test(subject)) return;
  const terms = subject.split(" ").filter(t => t !== "marca" && t !== "modelo");
  const family = exactCatalogFamily(terms[0]);
  if (family && ["adult", "accessory", "robot", "fan"].includes(family)) return;
  const noun = family ? terms.shift()! : "";
  if (!terms.length || terms.length > 7 || (!noun && terms.length < 2)) return;
  const numbered = terms.findIndex(t => /^\d{1,3}$/.test(t));
  if (!terms.some(t => model.test(t)) && !(noun && numbered > 0 && edition.test(terms[numbered + 1]))) return;
  return { noun, terms, quantity };
}

// A mixed department alone is insufficient. Require a corroborating device
// type and never interpret the target of "para..." as the product on sale.
export function modelFamily(row: Identity, noun: string) {
  const title = words(getPublicProductName(row.name));
  const head = title.split(/\b(?:para|compatibles?|tipo|incluye|con)\b/)[0].trim();
  if (!head || /\b(?:pack|combo|kit|set|repuesto|soporte|funda|protector|accesorio|estuche|carcasa|duplicado|regalo|replica|imitacion)\b/.test(head)) return false;
  const actual = catalogFamilyKey(head, "name");
  if (!noun) return !["accessory", "charger", "battery", "cable", "adult"].includes(actual ?? "");
  const family = catalogFamilyKey(noun);
  if (!family || family === "accessory" || (family === "camera" && /\b(?:grabadora?|dvr|nvr|timbre|doorbell)\b/.test(head))) return false;
  if (matchesCatalogProductFamily({ name: head, category: row.category }, noun)) return true;
  if (actual) return false;
  const shelf = words(row.category ?? "");
  if (catalogFamilyKey(shelf) !== family) return false;
  const type = singleField(row.technicalSpecs, "tipo de producto");
  if (type) return catalogFamilyKey(type) === family;
  return family === "camera" &&
    (/\b(?:doble lente|lente dual|ptz)\b/.test(head) ||
      /^(?:una? )?camara\b/.test(words(singleField(row.technicalSpecs, "incluye"))));
}

export function matchesModel(row: Identity, request: ModelQuery, correctBrand = false) {
  const title = words(getPublicProductName(row.name)).split(/\b(?:para|compatible|tipo|incluye|con)\b/)[0];
  const printed = words(singleField(row.technicalSpecs, "modelo"));
  const tokens = new Set((title + " " + printed).split(" "));
  if (request.noun) tokens.add(words(row.code));
  if (request.terms.some(t => /\d/.test(t) && !tokens.has(t))) return false;
  if (!modelFamily(row, request.noun)) return false;
  const declared = words(singleField(row.technicalSpecs, "marca"));
  const brand = words(resolveProductBrand({ name: title, brand: row.brand }) ?? "");
  if (declared && brand && declared !== brand) return false;
  const maker = declared || brand;
  const missing = request.terms.filter(t => !tokens.has(t) && !maker.split(" ").includes(t));
  if (missing.length) {
    // Only the brand may have a single typo. Never repair model numbers,
    // editions, colour or capacity, or accept a different family.
    if (!correctBrand || !request.noun || missing.length !== 1 || missing[0] !== request.terms[0] ||
        !/^[a-z]{5,}$/.test(missing[0]) || !/^[a-z]{5,}$/.test(maker) ||
        !oneSpellingEdit(missing[0], maker)) return false;
  }
  const index = request.terms.findIndex(t => /^\d+$/.test(t));
  if (index >= 0 && edition.test(request.terms[index + 1]) &&
      !(" " + title + " " + printed + " ").includes(" " + request.terms.slice(index, index + 2).join(" ") + " ")) return false;
  return true;
}

export function modelCandidates<T extends Identity>(request: ModelQuery, rows: T[], allowCorrection: boolean) {
  const digits = request.terms.filter(t => /\d/.test(t));
  const possible = rows.filter(r => digits.every(t =>
    r.code.toLowerCase() === t || r.name.toLowerCase().includes(t) || r.technicalSpecs?.toLowerCase().includes(t)));
  const exact = possible.filter(r => matchesModel(r, request));
  if (exact.length || !allowCorrection) return exact;
  const corrected = possible.filter(r => matchesModel(r, request, true));
  return corrected.length === 1 ? corrected : [];
}

// Bridge only our own unanswered clarification, never an adviser, a new
// subject, an old session or an affirmative response to a checkout question.
export function pendingModel(turns: Turn[], policy: Policy, image = false) {
  const context = turns.slice(0, policy.history + 1);
  const [latest] = context;
  if (!latest || latest.productContextCode || latest.unverifiedAttachment) return;
  const recent = (t: Turn) => {
    const age = +latest.createdAt - +t.createdAt;
    return age >= 0 && age <= windowMs && !t.media && !t.productContextCode && !t.unverifiedAttachment &&
      !t.outgoingPhoto && t.messageType === "TEXT" && t.status !== "deleted" && t.status !== "failed";
  };
  const trusted = (t: Turn) => recent(t) && t.astraReply && t.direction === "OUTBOUND";
  const buyer = (t: Turn) => recent(t) && validCustomer(t) && !protectedInquiry(t.content) &&
    !policy.rules.some(rule => (" " + words(t.content) + " ").includes(" " + words(rule.phrase) + " "));
  // Only skip complete, neutral exchanges. A bare yes answers the most
  // recent question and cannot jump back over an intervening conversation.
  const reply = normalizeRequest(latest.content);
  const price = /^(?:y )?(?:(?:el|su) )?(?:precio|cuanto cuesta|cuanto esta|hay stock|esta disponible)$/.test(reply);
  let offset = 1;
  if (!image && (price || units.test(reply) || modelVariant(reply))) {
    while (offset + 1 < context.length) {
      const answer = context[offset], question = context[offset + 1];
      if (!trusted(answer) || !buyer(question) || /[?¿]|S\//i.test(answer.content)) break;
      const subject = words(question.content);
      const text = words(answer.content);
      const hours = /^(?:horarios?(?: de atencion)?|a que hora (?:abren|cierran))$/.test(subject) && /^atendemos de /.test(text);
      const thanks = /^(?:muchas )?gracias$/.test(subject) && /^(?:de nada|con gusto|a ti|gracias a ti)$/.test(text);
      if (!hours && !thanks) break;
      offset += 2;
    }
  }
  const [bot, customer, earlierBot, earlier] = context.slice(offset);
  if (!bot || !customer) return;
  if (!trusted(bot) || !buyer(customer)) return;
  const question = (t: Turn) => Object.values(productQuestions).some(prompt => words(prompt) === words(t.content));
  if (image) {
    if (/[−+\-]|\d[.,]\d/.test(customer.content)) return;
    const quantity = offerQuantity(normalizeRequest(customer.content));
    if (!quantity || !earlierBot || !earlier || !trusted(earlierBot) || !question(earlierBot) || !buyer(earlier)) return;
    // Earlier replies used the plural even for a single unit.
    if (words(bot.content).replace(/^para cotizar 1 unidades /, "para cotizar 1 unidad ") !== words(codeOrPhotoQuestion(quantity))) return;
    const request = modelInquiry(earlier.content);
    if (request && !request.quantity) return { ...request, quantity };
    return;
  }
  if (!buyer(latest) || /[−+\-]|\d[.,]\d/.test(latest.content)) return;
  const request = modelInquiry(customer.content);
  if (!request) return;
  if (bot.content.trim() === variantQuestion) {
    const variant = modelVariant(reply);
    if (variant && !request.terms.includes(variant)) return { ...request, terms: [...request.terms, variant] };
    return;
  }
  if (!question(bot) || request.quantity) return;
  const quantity = units.test(reply) || bot.content.trim() === productQuestions.quote ? offerQuantity(reply) : undefined;
  if (!quantity && !price && !/^(?:si|claro|dale|de acuerdo|si claro)$/.test(reply)) return;
  return { ...request, quantity };
}
