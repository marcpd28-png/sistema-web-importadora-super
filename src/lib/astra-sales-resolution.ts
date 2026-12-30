import { selected } from "./astra-options";
import { pendingUnits } from "./astra-quantity-context";
import { advanceCommercial, commercialText, recallCommercial, pendingCode, type Commercial } from "./astra-commercial-memory";
import { approvedLesson } from "./astra-lesson-store";
import { eligibleLesson, type LessonRef } from "./astra-learning";
import { loadCatalogIdentities } from "./catalog-query";
import { salesGuard } from "./astra-eligibility";
import { attributeOptions, attributeRequest } from "./astra-attribute-search";
import { catalogRequest, webBrowseSubject } from "./astra-catalog-search";
import { catalogFamilyKey } from "./catalog-product-family";
import { productQueryTerms, resolveCatalogQuery } from "./catalog-query";
import { catalogStoreSearchUrl, hasAvailableStorefrontSearchResults } from "./store-catalog";
import {
  catalogAnswer,
  catalogKind,
  inquiryTurns,
  isGreeting,
  modelQuestion,
  astraGreeting,
  reelQuestion,
  normalizeRequest,
  priceRequest,
  plainCustomer,
  protectedInquiry,
  windowMs,
} from "./astra-sales-context";
import { albumFiles, compatiblePhotoStorage, observePhoto, photoCandidates, photoCaption, photoFamily, samePhotoFamily, type Observation, type ReelProduct } from "./astra-visual-inquiry";
import { photoOption } from "./astra-photo-options";
import { customerPreference, preferenceOptions } from "./astra-customer-preferences";
import { pairReply, pairText, type PairOffer } from "./astra-pair-offer";
import { followUpLead, followUpRequest, followUpSelection, type Lead } from "./astra-sales-follow-up";
import { catalogTitle, currentOptions, identities, stillUnavailable, semanticOffer } from "./astra-catalog-retrieval";
import { productNeed, semanticEnabled } from "./astra-semantic";
import { reviewedArtwork } from "./astra-catalog-evidence";
import { guidanceFor, guidanceText, requestedProduct, writtenTopic, type Guidance, type WrittenTopic } from "./astra-sales-continuity";
import { isAdultAssistantProduct } from "./shop-assistant";
import { catalogImageAliases, imageCodeKey } from "./catalog-image-codes";
import { words, type AstraChannel, type Evidence, type Policy } from "./astra-policy";
import { validCustomer } from "./astra-conversation";
import { alternativesText, findAlternatives, type Alternatives } from "./astra-alternatives";
import {
  chooseContents, chooseContentsFormal, contentsChoiceReply, contentsChoices, contentsEvidence,
  contentsInquiry, contentsProduct, contentsText, type Contents,
} from "./astra-contents";
import { catalogPhotoCode } from "./telegram-product-image";
import { getPublicProductName } from "./product-name";
import { formatCurrency } from "./utils";
import type { Turn } from "./whatsapp-draft";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";
import { photoIntent } from "./astra-photo-request";
import { primaryPhoto } from "./astra-product-delivery";
import { maxStockAlternatives, stockAlternatives, unavailableByName } from "./astra-stock-alternative";
import { matchesModel, modelCandidates, modelFamily, modelInquiry, pendingModel, variantQuestion, type ModelQuery } from "./astra-model-inquiry";
import { catalogConstraint, emoModels, inches, measuredOptions, namedRobot } from "./astra-catalog-constraints";
import { catalogCode, galleryQuery, matchesCode } from "./astra-gallery-filter";
import { alternativeQuestion, briefInquiry, briefOptions, briefText, choiceQuestion, offeredItem, offerReply, type ShortOffer } from "./astra-brief-offer";
import { isBlockedPublicProductCode } from "./public-product-blocklist";
import { orderContext, orderAnswer, refreshOrder, type OrderReference } from "./astra-web-order";
import {
  delayedDelivery,
  delayReply,
  serviceInquiry,
  shoppingInquiry,
  quotationQuery,
  formalQuote,
} from "./astra-inquiry-routing";

type Row = Awaited<ReturnType<typeof identities>>[number];
type Kind = "camera" | "carSpeaker" | "speakers" | "panel" | "code" | "reel" | Observation["category"];
type Group = { kind: Kind; codes: string[]; unavailable?: ReelProduct & { soldOut?: boolean } };
export type SalesPlan = {
  commercial?: Commercial;
  type: "catalog" | "catalogSearch" | "categories" | "greeting" | "ask" | "products" | "delay" | "dispatchFollowUp" | "alternatives" | "webOrder";
  catalogSearch?: { requested: string; corrected: string };
  order?: OrderReference;
  alternatives?: Alternatives;
  groups: Group[];
  recall?: "stock"|"price"|"details"|"photo";
  photos?: boolean;
  availabilityReply?: boolean;
  bulk?: boolean;
  pink?: boolean;
  comas?: boolean;
  visual?: boolean;
  formal?: boolean;
  screenSizes?: number[];
  requestedInches?: number[];
  brief?: ShortOffer;
  modelQuery?: ModelQuery;
  pair?: PairOffer;
  followUp?: Lead;
  guidance?: Guidance;
  writtenOnly?: WrittenTopic;
  previousOffer?: boolean;
  poolSize?: boolean;
  clarifyProduct?: "inches" | "panel" | "brand" | "delivery" | "promotion" | "screenPorts" | "variant" | "unknownModel" | "quantityModel";
  clarifyPhoto?: "label" | "several" | "conflict" | "fan" | "robot" | "camera" | "woofer";
  comparedWith?: { id: string; code: string; name: string; price: number };
  contents?: Contents | "clarify" | "choose";
  note?: "cooling" | "edition" | "charge" | "cameraExample";
};
const sources = { identities, currentOptions, observePhoto,
  semantic: (message: string, rows: Row[], limit: number) =>
    semanticEnabled() ? semanticOffer(message, rows, limit) : Promise.resolve([]) };
const safeTitle = (r: Pick<Row, "name" | "code">) =>
  !isBlockedPublicProductCode(r.code) && !/https?:|www\.|[@\r\n<>]/i.test(r.name + r.code);
const sellable = (r: Row) =>
  r.isVisible &&
  r.stockUnits > 0 &&
  Number(r.unitPrice) > 1 &&
  safeTitle(r);

function unavailableGroup(row: Row, kind: Kind = "code"): Group {
  const { id, code, name } = row;
  return { kind, codes: [], unavailable: { id, code, name, soldOut: row.stockUnits <= 0 } };
}

// Use a fresh identity for the selected SKU even when the search index is warm.
// The approval only identifies a product. Normal rendering, eligibility, stock
// alternatives and final dispatch verification still apply.
export async function lessonReply(ref:LessonRef, source:string, policy:Policy, attachmentId?:string) {
  const [item]=(await loadCatalogIdentities({...salesGuard,id:ref.productId,code:ref.code})).map(catalogTitle);
  if (!item || item.name!==ref.name || !safeTitle(item) || isAdultAssistantProduct(item) || reviewedArtwork(item)?.conflict) return;
  const catalog=await identities();
  const noun=attachmentId ? undefined : modelInquiry(source)?.noun;
  if (!attachmentId && !eligibleLesson(source,item,[item,...catalog.filter(r=>r.id!==item.id)])) return;
  const sold=item.stockUnits<=0;
  if (!sold && !sellable(item)) return;
  const group:Group=sold ? unavailableGroup(item) : {kind:"code",codes:[item.code]};
  let cards:Card[]=[];
  if (!sold) {
    cards=await currentOptions([item]);
    if (cards.length!==1 || !primaryPhoto(cards[0])) return;
  } else if (!selected(policy,"stock")) {
    const options=stockAlternatives(item,catalog).filter(r=>!reviewedArtwork(r)?.conflict && (!noun || modelFamily(r,noun)));
    cards=(await currentOptions(options)).filter(c=>!isAdultAssistantProduct(c) && primaryPhoto(c))
      .slice(0, Math.min(maxStockAlternatives, policy.products));
    group.codes=cards.map(c=>c.code);
  }
  const evidence:Evidence={
    lesson:ref, writer:"Datos verificados de la tienda",reason:"Producto revisado por administración",history:policy.history,
    ...(attachmentId ? {medium:"image" as const,mediaQuote:{code:ref.code,attachmentId},recognized:true} : {}),
    resolution:{type:"products",groups:[group],...(!sold ? {brief:{query:item.code}} : {})},
    products:cards.map(c=>({id:c.id,code:c.code,name:c.name,price:c.unitPrice,stock:c.stockUnits,photo:primaryPhoto(c)})),
  };
  const text=resolutionText(evidence,cards,policy);
  if (text) return {status:200 as const,text,evidence};
}

// A customer often replies to the photo question with the code printed on
// the box. Match the whole reference, retaining punctuation and every digit.
function salesReference(raw: string, q: string, rows: Row[]) {
  const buds = /^(?:(?:la marca es|precio de|tienen|busco|modelo) )?(?:los )?super ?buds ?([1-9]\d{0,2})(?: tienen)?$/.exec(q);
  if (buds) {
    const model = new RegExp("\\bsuper ?buds ?" + buds[1] + "\\b");
    const matches = rows.filter(r => {
      const title = words(getPublicProductName(r.name));
      return model.test(title) && /\b(?:audifonos?|auriculares?|bluetooth|bt)\b/.test(title) &&
        !/\b(?:funda|cable|estuche|repuesto|cargador|protector|para)\b/.test(title);
    });
    if (matches.length === 1) return { item: matches[0] };
    return;
  }
  const key = raw.trim().replace(/^[¿¡]/, "").replace(/[!?]+$/, "")
    .replace(/^(?:hola[, ]+)?(?:ya )?lleg[oó] (?:el )?/i, "")
    .replace(/^(?:hola[, ]+)?(?:(?:cotizar|cot[ií]zame|cotiza|precio|stock|del|de|tienes?|tienen|hay|el|c[oó]digo|sku|modelo) )+/i, "");
  const requested = /^([a-z]{1,6}\d{2,6}(?:[-_][a-z0-9]{1,12}){0,2})(?: \1)?$/i.exec(key)?.[1]?.toUpperCase();
  if (!requested) return;
  const exact = rows.filter(r => r.code.toUpperCase() === requested);
  if (exact.length) return exact.length === 1 ? { item: exact[0] } : undefined;
  if (!/[-_]/.test(requested)) return;
  const printed = rows.filter(r => matchesCode(requested, r) &&
    /^\s*\(([^()]+)\)/.exec(r.name)?.[1].toUpperCase() === requested);
  if (printed.length === 1) return { item: printed[0], printed: requested };
}

function reelGroup(obs: Observation, catalog: Row[]): Group {
  const unknown: Group = { kind: "reel", codes: [] };
  if (!obs.reel) return unknown;
  const { id, code, name } = catalogTitle(obs.reel);
  const row = catalog.find(r => r.id === id && r.code === code && r.name === name);
  if (!row || !safeTitle(row) || isAdultAssistantProduct(row) || !compatiblePhotoStorage(obs, row.name)) return unknown;
  if (obs.sku && !catalogImageAliases(row).includes(imageCodeKey(obs.sku))) return unknown;
  const model = words(obs.model);
  if (/\d/.test(model) && !(" " + words(name) + " ").includes(" " + model + " ")) return unknown;
  if (!row.isVisible || row.stockUnits <= 0)
    return unavailableGroup(row, "reel");
  return sellable(row) ? { kind: "reel", codes: [code] } : unknown;
}
const priceOrder = (a: Row, b: Row) =>
  Number(a.unitPrice) - Number(b.unitPrice) || a.code.localeCompare(b.code);
const largeScreen =
  /^(?:(?:quisiera|quiero|necesito|busco|me interesa|tienes?|tienen|hay|deseo|me das|me da|informacion|sobre|precio|precios|de|las|una) )*(?:tabletas? gigantes?|tablets? gigantes?|pantallas? interactiv[oa]s?)(?: |$)/;
function requestedScreens(q: string, turns: Turn[], offset: number, history: number) {
  let query = q;
  if (!largeScreen.test(query)) {
    if (!turns[offset]?.astraReply || !/\b(?:[1-9]\d|precios?|cuanto)\b/.test(q)) return;
    for (const t of turns.slice(offset, history + 1)) {
      if (
        t.status === "deleted" ||
        t.status === "failed" ||
        t.media ||
        turns[0].createdAt.getTime() - t.createdAt.getTime() > windowMs
      )
        break;
      if (t.astraReply) continue;
      if (!validCustomer(t)) break;
      query = normalizeRequest(t.content) + " " + query;
      if (largeScreen.test(query)) break;
    }
  }
  const subject = largeScreen.exec(query);
  if (!subject) return;
  const details = query.slice(subject[0].length).trim();
  if (!details) return [];
  if (
    !/^(?:(?:hay|tienen|de|y|o|pulgadas?|pulg|[1-9]\d) )*[1-9]\d(?: pulg(?:adas?)?)?(?: no)?(?: (?:me das|dame|quiero|quisiera|cuanto cuestan|cuanto cuesta|precios?)(?: (?:el |los )?precios?)?(?: de (?:los |las )?(?:[1-5]|dos|tres|cuatro|cinco))?)?$/.test(
      details,
    )
  )
    return;
  const sizes = [...new Set((details.match(/\b[1-9]\d\b/g) ?? []).map(Number))];
  return sizes.length > 0 && sizes.length <= 5 ? sizes : undefined;
}
const hasCamera = (t: string) =>
  /\bcamaras? (?:digital(?:es)? )?(?:para |de )?(?:nin[oa]s?|infantil(?:es)?|kids)\b/.test(t);
const wantsPhotos = (t: string) =>
  photoIntent(t) === "request" ||
  /\b(?:me envia[nsm]?|me muestra[n]?|me manda[nst]?|me pasa[nst]?) (?:las? )?(?:fotos?|imagenes)\b/.test(t);
const bulk = (t: string) => /\b(?:por mayor|al mayor|desde \d+ del mismo codigo|mayoristas?)\b/.test(t);
const codeIn = (r: Row, text: string) => (" " + text + " ").includes(" " + words(r.code) + " ");
const eligibleCode = (s: string) => /^[A-Z]{1,5}\d{2,6}(?:-[A-Z0-9]+)?$/i.test(s);

function fromContext(turns: Turn[], batch: Turn[], history: number) {
  const prev = turns.slice(batch.length, history + 1);
  const text: string[] = [];
  // A new greeting may offer to resume a recent quoted item. A short
  // confirmation can only select an item from the current session.
  const horizon = isGreeting(normalizeRequest(plainCustomer(turns[0]))) ? 48 * 3600_000 : 2 * windowMs;
  for (const t of prev) {
    if (
      turns[0].createdAt.getTime() - t.createdAt.getTime() > horizon ||
      t.status === "deleted" ||
      t.status === "failed"
    )
      break;
    if (t.outgoingPhoto && !t.astraReply) break;
    if (t.media) {
      if (!plainCustomer(t)) continue;
      break;
    }
    if (validCustomer(t) && /\b(?:olvida|otra cosa|otro producto|cambiando de tema)\b/.test(words(t.content)))
      break;
    text.push(normalizeRequest(t.content));
    if (validCustomer(t) && !isGreeting(normalizeRequest(t.content))) break;
  }
  return text.join(" ");
}

// Restrict automated selections to the complete request. Composite questions
// outside this grammar still use the existing bundle analyser.
export function chooseText(q: string, prior: string, rows: Row[], limit: number) {
  const photo = wantsPhotos(q) && photoIntent(q) !== "avoid";
  const follow =
    /^(?:(?:me )?(?:puedes? |pueden )?(?:envia(?:r|me|n|s)?|manda(?:r|me|n|s)?|muestra(?:me|n|s)?|pasa(?:me|n|s)?) )?(?:las? )?(?:fotos?|imagenes?)(?: de (?:los |las )?(?:modelos? )?disponibles?)?$/.test(
      q,
    );
  const point =
    /^(?:(?:quiero|me interesa|es) )?(?:ese|este|esa|esta|el mismo|la misma)(?: producto| modelo| articulo)?$/.test(
      q,
    );
  const intro =
    /^(?:(?:precio|precios|de|del|la|el|los|las|cuanto|cuesta|cuestan|esta|estan|estas|tiene|tienen|hay|aun|disponibles?|quiero|busco|necesito|me interesa|me interesan|a como|venden|en|stock|me envia|me envian|enviame|fotos|fotos de|foto) )+/;
  const subject = q.replace(intro, "").replace(/ (?:al mayor|por mayor|mayorista)$/, "");
  const byName = (re: RegExp) => rows.filter((r) => re.test(words(r.name))).sort(priceOrder);
  const plan: SalesPlan = { type: "products", groups: [], photos: photo, bulk: bulk(q) };
  let found: Row[] = [],
    kind: Kind = "code";
  if (
    (hasCamera(subject) &&
      /^camaras? (?:digital(?:es)? )?(?:para |de )?(?:nin[oa]s?|infantil(?:es)?|kids)(?: (?:en )?(?:color )?(?:rosad[ao]|rosa))?$/.test(
        subject,
      )) ||
    ((follow || point) && hasCamera(prior))
  ) {
    kind = "camera";
    found = rows
      .filter((r) => hasCamera(words(r.name)) && /camaras? infantiles?/.test(words(r.category ?? "")))
      .sort(priceOrder);
    plan.pink = /\b(?:rosad[ao]|rosa)\b/.test(q);
    plan.bulk = plan.bulk || ((follow || point) && bulk(prior));
  } else if (
    /^(?:carros? parlantes?|parlantes? (?:en |con |de )?(?:forma de |diseno de |tipo )?carros?)$/.test(
      subject,
    )
  ) {
    kind = "carSpeaker";
    found = byName(/\bparlante\b.*\b(?:diseno|modelo|tipo|forma de) (?:de )?carro\b/);
  } else if (/^parlantes?(?: bluetooth)?$/.test(subject) && !photo) {
    kind = "speakers";
    const options = byName(/\bparlante bluetooth\b/).filter(
      (r) =>
        /parlantes/.test(words(r.category || "")) &&
        !/\b(?:auto|carro|repuesto|microfono|combo|adaptador)\b/.test(words(r.name)),
    );
    const diverse = [/\bmini\b/, /\b(?:luces|led)\b/, /\b(?:pulgadas|portatil)\b/].map((re) =>
      options.find((o) => re.test(words(o.name))),
    );
    found = [...new Set([...diverse.filter((r): r is Row => !!r), ...options])];
  } else if (/^(?:focos? ventilador(?:es)?|ventilador(?:es)? (?:de )?focos?)$/.test(subject)) {
    found = byName(/\bfoco\b.*\bventilador\b|\bventilador\b.*\bfoco\b/).filter(
      (r) => !/\b(?:calefactor|repuesto)\b/.test(words(r.name)),
    );
  } else if (
    /^(?:cuentas? con (?:el )?)?(?:parlante )?jbl (?:charge|chatge) ?\d{1,2}(?: (?:cual es su precio|precio|cuanto cuesta))?$/.test(
      subject,
    )
  ) {
    const model = subject.match(/\d{1,2}/)![0];
    found = byName(new RegExp("\\bjbl\\b.*\\bcharge ?" + model + "\\b"));
    if (subject.includes("chatge")) plan.note = "charge";
  } else if (/^(?:robot )?loona(?: deskmate)?$/.test(subject)) {
    found = byName(/\brobot\b.*\bloona\b/);
    if (subject.includes("deskmate")) plan.note = "edition";
  } else if (
    /^ventilador(?:es)?(?: por unidad)?(?: y (?:tambien )?(?:con )?aire frio(?: que bota)?(?: por unidad)?)?$/.test(
      subject,
    )
  ) {
    found = byName(/\bventilador\b/).filter(
      (r) =>
        !/\b(?:foco|aspas de repuesto|repuesto|cable|soporte|base de|cpu|calefactor|motor para|laptop|auto)\b/.test(
          words(r.name),
        ),
    );
    if (subject.includes("aire frio")) plan.note = "cooling";
  } else if (follow || point) {
    const contextCodes = rows.filter((r) => eligibleCode(r.code) && codeIn(r, prior));
    if (contextCodes.length === 1) found = contextCodes;
    else if (!contextCodes.length && /\b(?:panel|planel)\b.*\bled\b.*\bmatrix\b|\bled matrix\b/.test(prior)) {
      const size = /\b(\d+) (?:x ?)?(\d+)(?: cm|cm)?\b/.exec(prior);
      if (size)
        found = byName(/\bled\b.*\bmatrix\b/).filter((r) =>
          words(r.name)
            .replaceAll(" ", "")
            .includes(size[1] + "x" + size[2] + "cm"),
        );
    }
    if (found.length !== 1) return;
    plan.bulk = bulk(prior);
    if (/\bled\b.*\bmatrix\b/.test(words(found[0].name))) kind = "panel";
  } else if (photo) {
    const m =
      /^(?:(?:me )?(?:envia(?:r|me|n|s)?|manda(?:r|me|n|s)?|muestra(?:me|n|s)?) )?(?:las? )?(?:fotos?|imagenes?) (?:de |del )?(?:codigo )?([a-z]{1,5}\d{2,6})$/.exec(
        q,
      );
    if (m) found = rows.filter((r) => r.code.toUpperCase() === m[1].toUpperCase());
  }
  if (!found.length) return;
  plan.groups.push({ kind, codes: found.slice(0, limit).map((r) => r.code) });
  return plan;
}

function verifiedName(c: Pick<Card, "name">) {
  return getPublicProductName(c.name).replace(/\s+/g, " ").trim().slice(0, 105);
}
const title = (c: Card, kind: Kind) => {
  const name = words(c.name);
  if (kind === "carSpeaker")
    return "Parlante con forma de carro " + (c.name.match(/\bCH-J\d+\b/i)?.[0] ?? "");
  if (kind === "panel")
    return "Panel LED Matrix flexible " + (c.name.match(/\b\d+\s*x\s*\d+\s*cm\b/i)?.[0] ?? "");
  if (kind === "red_stick") return "Consola GameStick X2 de caja roja";
  if (kind === "desktop_robot") return "Robot " + (name.match(/\bemo ?[12]\b/)?.[0]?.toUpperCase() ?? "EMO");
  return verifiedName(c);
};
function selectedPreferenceLimit(p:Policy){return selected(p,"preference")?1:p.products;}
function line(c: Card, kind: Kind, volume: boolean, policy?:Policy) {
  const name=title(c,kind).trim();
  let body = (selected(policy,"code") ? "("+c.code+") "+name : name+" ("+c.code+")")+" a "+c.unitPrice+" por unidad.";
  const minimum = c.wholesaleMinQty,
    price = c.wholesalePriceValue;
  if (volume && price && price > 0 && price < c.unitPriceValue && minimum > 1 && minimum <= c.stockUnits) {
    const symbol = c.unitPrice.replace(/[\d.,]+$/, "").trim();
    body +=
      " Desde " +
      minimum +
      " del mismo código, " +
      c.wholesalePrice +
      " c/u. Por " +
      minimum +
      " serían " +
      formatCurrency((Math.round(price * 100) * minimum) / 100, symbol) +
      ", sin envío.";
  } else if (volume && price === c.unitPriceValue) body += " Precio único.";
  else if (volume) body += " No tengo una tarifa mayorista confirmada para esta cantidad.";
  return body;
}

export function resolutionText(ev: Evidence, cards: Card[], policy: Policy) {
  const p = ev.resolution;
  if (!p || !policy.enabled || p.guidance) return;
  if (p.commercial) {
    if (p.type !== "products" || cards.length !== ev.products.length || ev.photoIntent !== "avoid" ||
        cards.some((c,i)=>c.id!==ev.products[i].id || c.code!==ev.products[i].code || c.name!==ev.products[i].name ||
          !safeTitle(c) || isAdultAssistantProduct(c) || c.stockUnits<1 || !(c.unitPriceValue>1))) return;
    return commercialText(p.commercial,cards,policy);
  }
  if(p.recall){
    const codes=p.groups[0]?.codes;
    if(!policy.interpretNames || !policy.history || p.type!=="products" || p.groups.length!==1 ||
       !cards.length || cards.length>policy.products || cards.length!==codes?.length ||
       (p.recall==="photo" && !policy.matchPhoto) ||
       cards.some((c,i)=>c.code!==codes[i] || c.stockUnits<1 || c.unitPriceValue<=1 ||
         c.artwork?.conflict || !safeTitle(c) || isAdultAssistantProduct(c)))return;
    if(cards.length>1){
      const question=p.recall==="photo"?"¿De cuál quieres ver la foto?":p.recall==="details"?
        "¿De cuál quieres conocer las características?":"¿Cuál quieres cotizar?";
      return cards.map((c,i)=>(i+1)+". "+line(c,"code",false,policy)).join("\n")+"\n"+question+" Dime el número de opción.";
    }
    const c=cards[0];
    const facts=p.recall==="details" ? verifiedDetails(c).filter(v=>
      /^(?:Potencia(?: declarada)?|Velocidad|Capacidad|Montaje|Control|Iluminación|Conexión|Dimensiones|Diámetro|Material|Batería|Incluye|Característica \d+) [·:]? ?/i.test(v) &&
      !/[!?]/.test(v)).slice(0,3) : [];
    const feature=p.recall==="details"?facts.join("\n")||sellingPoint(c):"";
    const ask=p.recall==="details"&&!feature?"¿Qué dato te interesa, medidas, funciones o qué incluye?":"¿Cuántas unidades te gustaría llevar?";
    return line(c,"code",true,policy)+" "+(c.stockUnits===1?"Queda 1 unidad.":"Quedan "+c.stockUnits+" unidades.")+
      (feature?"\n"+feature:"")+"\n"+ask;
  }
  if (p.contents === "clarify") {
    if (!policy.interpretNames || cards.length || ev.products.length) return;
    return policy.tone === "formal"
      ? "¿Qué modelo o color le interesa? También puede enviarme una foto de la caja para revisar qué incluye y darle el precio."
      : "¿Qué modelo o color te interesa? También puedes enviarme una foto de la caja para revisar qué incluye y darte el precio.";
  }
  if (p.type === "delay") return delayNotice(policy);
  if (p.type === "dispatchFollowUp") return dispatchFollowUpText;
  if (p.type === "greeting") {
    if (policy.greeting) return policy.greeting;
    if (cards.length === 1 && cards[0].id === ev.products[0]?.id && p.groups[0]?.kind === "panel")
      return (
        "¡Hola! ¿Deseas continuar con el " +
        title(cards[0], "panel") +
        " (" +
        cards[0].code +
        ") o buscas otro producto?"
      );
    return astraGreeting;
  }
  if (p.type === "catalog" || p.type === "categories")
    return policy.catalog === "advisor" ? undefined : catalogAnswer(p.type,policy);
  if (p.type === "ask" && p.clarifyProduct) {
    if (!policy.interpretNames || cards.length || ev.products.length) return;
    if (p.clarifyProduct === "variant") return variantQuestion;
    if (p.clarifyProduct === "quantityModel")
      return "¿Me confirmas el modelo o código para calcular el total de esa cantidad?";
    if (p.clarifyProduct === "unknownModel")
      return "No pude verificar esa versión en el catálogo. ¿Me confirmas el modelo completo?";
    if (p.clarifyProduct === "brand")
      return "¿Qué producto de esa marca buscas? Con el tipo de artículo o el modelo puedo cotizarlo.";
    if (p.clarifyProduct === "promotion")
      return selected(policy,"promo") ? "¿Puedes enviarme una captura del anuncio con el producto y su precio para verificar la promoción?" : "¿Me compartes el producto y el precio que viste en la promoción? Así puedo compararlo con el precio vigente.";
    if (p.clarifyProduct === "screenPorts")
      return selected(policy,"ports") ? "Para revisar la compatibilidad, ¿me compartes el modelo de tu laptop y una foto de sus puertos de video?" : "Para buscar otra pantalla compatible y cotizarla, ¿qué modelo exacto de laptop tienes y qué puertos de video usa?";
    if (p.clarifyProduct === "delivery")
      return "¿Qué producto buscas y en qué distrito o ciudad lo recibirías? Así puedo revisar el precio y el envío.";
    return p.clarifyProduct === "inches"
      ? "¿Qué producto buscas en esa medida? Así puedo revisar el precio y la disponibilidad."
      : "¿Buscas un panel solar u otro tipo de panel portátil? Así puedo verificar la potencia y el precio.";
  }
  if (p.type === "ask")
    return pricePrompt(policy);
  if ((p.visual && !policy.images) || (p.photos && !policy.matchPhoto) || !p.groups.length) return;
  if (p.visual && cards.some(c => c.artwork?.conflict || isAdultAssistantProduct(c) || !safeTitle(c))) return;
  if (p.clarifyPhoto) {
    if (!p.visual || cards.length || ev.products.length || p.groups.length !== 1 || p.groups[0].kind !== "unknown") return;
    if (p.clarifyPhoto === "several")
      return selected(policy,"uncertain") ? "Veo varios artículos en la foto. ¿Puedes describirme cuál te interesa?" : "¿Cuál de los productos de la imagen te interesa? Puedes señalarlo o enviarme un recorte para darte el precio.";
    if (p.clarifyPhoto === "conflict")
      return "No puedo confirmar el modelo con esos datos. ¿Me envías una foto de la etiqueta de la caja para verificar el precio?";
    if (p.clarifyPhoto === "woofer")
      return "El anuncio del P101 indica 12 pulgadas y la ficha indica 10. ¿Qué medida buscas para cotizarte el parlante correcto?";
    if (p.clarifyPhoto === "fan")
      return selected(policy,"fan") ? "Veo un ventilador. ¿Dónde lo instalarías, en la pared, el techo, una mesa o el piso?" : "Veo un ventilador. ¿Lo buscas de mesa, de pedestal, de pared o de techo? Así puedo mostrarte opciones con precio.";
    if (p.clarifyPhoto === "robot")
      return selected(policy,"robot") ? "¿Me envías una foto de cerca de la etiqueta del robot para verificar el modelo?" : "¿Se ve el nombre del robot en la caja o en otra toma? Así puedo distinguir el modelo y darte el precio.";
    if (p.clarifyPhoto === "camera")
      return "¿Necesitas la cámara con ese mismo diseño o te muestro modelos similares con precio?";
    return selected(policy,"label") ? "¿Puedes escribirme la marca y el modelo de la etiqueta para comprobar el precio y el stock?" : "¿Me muestras la etiqueta o el frente de la caja? Con la marca o el modelo puedo verificar el precio y el stock.";
  }
  if (
    cards.length !== ev.products.length ||
    cards.some(
      (c, i) =>
        !c.id ||
        c.id !== ev.products[i].id ||
        c.code !== ev.products[i].code ||
        c.name !== ev.products[i].name ||
        !(c.stockUnits > 0 && c.unitPriceValue > 1) ||
        /[\r\n@<>]|https?:|www\./i.test(c.name + c.code),
    )
  )
    return;
  if (p.contents === "choose") {
    if (!policy.interpretNames || cards.length < 2 || cards.length > Math.min(3, policy.products) ||
        cards.some((c, i) => c.code !== p.groups[0].codes[i] || isAdultAssistantProduct(c) || !safeTitle(c))) return;
    const offer = briefText({ query: "" }, cards);
    if (!offer) return;
    return offer.slice(0, offer.lastIndexOf("\n") + 1) + (policy.tone === "formal" ? chooseContentsFormal : chooseContents);
  }
  if (p.contents) {
    if (cards.length !== 1 || p.groups[0].codes[0] !== cards[0].code || isAdultAssistantProduct(cards[0]) || !safeTitle(cards[0])) return;
    return contentsText(p.contents, cards[0], policy);
  }
  if (p.type === "alternatives")
    return p.alternatives ? alternativesText(p.alternatives, cards, policy) : undefined;
  if (p.pair) {
    if (p.groups.length !== 1 || p.groups[0].codes.length !== 2 || cards.some((c, i) =>
        p.groups[0].codes[i] !== c.code || !safeTitle(c) || isAdultAssistantProduct(c))) return;
    return pairText(p.pair, cards, policy);
  }
  if (p.brief) {
    if (!policy.interpretNames) return;
    const model = p.modelQuery;
    if (model && (!cards.length || cards.some(c => !safeTitle(c) || isAdultAssistantProduct(c) ||
        c.artwork?.conflict || !matchesModel(c, model, !selected(policy, "literal"))))) return;
    // A buyer can still ask for the live total of an already quoted SKU.
    // Never recommend a disputed presentation or use it as a photo match.
    if (cards.some(c => c.artwork?.conflict) && (cards.length !== 1 || !p.brief.quantity ||
        p.brief.query !== cards[0].code || p.brief.attributes || p.brief.preference || p.brief.fact ||
        p.brief.carton || p.brief.wholesale || p.brief.photoOption || p.brief.alternative ||
        p.photos || p.visual || p.followUp || p.poolSize || p.comparedWith)) return;
    if (p.brief.photoOption && (!p.visual || p.groups.length !== 1 || p.groups[0].codes.length !== 1 ||
        p.groups[0].codes[0] !== p.brief.query)) return;
    const line = briefText(p.brief, cards, policy);
    if (p.followUp || p.poolSize) {
      if (!line || !cards.length || cards.length > policy.products || p.groups.length !== 1 ||
          p.groups[0].codes.length !== cards.length || cards.some((c, i) => !safeTitle(c) ||
            isAdultAssistantProduct(c) || c.code !== p.groups[0].codes[i])) return;
      if (p.poolSize) {
        const size = /^piscina inflable (\d+) (\d+) (\d+)cm\b/.exec(words(getPublicProductName(cards[0].name)));
        if (!size || cards.length !== 1) return;
        return "Tengo confirmada la piscina de " + size.slice(1).join(" × ") + " cm (" + cards[0].code +
          ") a " + cards[0].unitPrice + ". ¿Qué largo mínimo necesitas?";
      }
      const lead = p.followUp && followUpLead(p.followUp, cards);
      if (!lead) return;
      return lead + "\n" + line;
    }
    if (!p.comparedWith) return line;
    if (!line || !policy.interpretNames || cards.length !== 1 || cards[0].code !== p.brief.query ||
        p.comparedWith.id === cards[0].id || !(cards[0].unitPriceValue < p.comparedWith.price)) return;
    return "De las dos opciones, esta cuesta menos por unidad.\n" + line;
  }
  const out: string[] = [];
  if (p.requestedInches) {
    const missing = p.requestedInches.filter(n => !cards.some(c => inches(c.name) === n));
    for (const n of missing) out.push("De " + n + " pulgadas no tengo disponibilidad confirmada.");
    if (missing.length === p.requestedInches.length) out.push("Como alternativa tengo otra medida en stock.");
  }
  if (p.screenSizes)
    out.push(
      "Si te refieres a las pantallas interactivas tipo tablet gigante, estas son las opciones disponibles.",
    );
  if (p.note === "charge")
    out.push("¿Te refieres al JBL Charge? Esta es la opción que tengo en el catálogo.");
  if (p.note === "edition")
    out.push("Tengo este robot Loona. La ficha no confirma que sea la versión DeskMate.");
  if (p.note === "cameraExample")
    out.push(
      "No puedo confirmar que sea el mismo diseño de tu foto. Te muestro la cámara infantil disponible para que puedas compararla.",
    );
  if (p.note === "cooling")
    out.push(
      "Sí, vendemos por unidad. Estos modelos son ventiladores. No tengo confirmado que enfríen el aire.",
    );
  if (p.availabilityReply)
    out.push(
      cards.length === 1
        ? "Este es el modelo que tenemos disponible."
        : "Estos son los modelos que tenemos disponibles.",
    );
  const lookup = new Map(cards.map((c) => [c.code, c]));
  for (const [i, g] of p.groups.entries()) {
    const items = g.codes.map((s) => lookup.get(s)).filter((c): c is Card => !!c);
    if (items.length !== g.codes.length) return;
    if (g.kind === "reel" && items.some(c => c.artwork?.conflict || isAdultAssistantProduct(c))) return;
    const prefix = p.visual && p.groups.length > 1 ? "Foto " + (i + 1) + ". " : "";
    if (g.unavailable) {
      const original = g.unavailable;
      if (!safeTitle(original) || items.length > Math.min(maxStockAlternatives, policy.products)) return;
      const label = verifiedName(original);
      out.push(prefix + (g.kind === "reel" ? "El producto del video es " + label + ". " : label + ". ") +
        (original.soldOut ? "Por ahora está agotado. 😔" : "Por ahora no está disponible."));
      if (p.previousOffer) out.push("No tengo confirmado el precio del video.");
      if (items.length > 1) out.push("😊 Te muestro estas alternativas con stock.");
      for (const other of items) {
        if (selected(policy,"stock") || !original.soldOut || other.id === original.id || other.code === original.code ||
            !safeTitle(other) || isAdultAssistantProduct(other) || !primaryPhoto(other) || other.artwork?.conflict ||
            (p.modelQuery?.noun && !modelFamily(other, p.modelQuery.noun))) return;
        out.push((items.length === 1 ? "Como alternativa tengo en stock " : "• ") + line(other, "code", !!p.bulk, policy));
      }
      if (!items.length && original.soldOut) {
        out.push("¿Qué característica te interesa más? Con ese dato puedo buscar otra opción.");
      }
      continue;
    }
    if (g.kind === "reel" && !items.length) {
      out.push(prefix + reelQuestion);
      continue;
    }
    if (g.kind === "starlink_mini" && !items.length) {
      out.push(prefix + "Necesito verificar el stock del kit Starlink Mini. ¿Te gustaría ver otros kits disponibles?");
      continue;
    }
    if (g.kind === "unknown") {
      out.push(prefix + modelQuestion);
      continue;
    }
    if (!items.length) return;
    if (g.kind === "kids_sphere") {
      const versions = items.map((c) => c.unitPrice);
      if (new Set(versions).size === 1 && !p.bulk) {
        out.push(
          prefix +
            "Alexa Echo Dot Kids esférico a " +
            versions[0] +
            " por unidad. Diseños disponibles según catálogo, " +
            items
              .map((c) =>
                c.code
                  .replace(/^[A-Z]+\d+-/i, "")
                  .toLowerCase()
                  .replace("buho", "búho")
                  .replace("rainbow", "arcoíris")
                  .replace("dragon", "dragón"),
              )
              .join(", ") +
            ".",
        );
        continue;
      }
    }
    if (g.kind === "desktop_robot")
      out.push(
        prefix +
          "Parece un robot EMO. No se distingue la versión en la imagen. Estas son las opciones disponibles.",
      );
    else if (prefix) out.push(prefix.trim());
    for (const c of items) out.push(line(c, g.kind, !!p.bulk || (selected(policy,"volume") && Number(c.wholesalePriceValue)>1) || ["panel", "carSpeaker"].includes(g.kind), policy));
    if (g.kind === "desktop_robot")
      out.push("¿En el video vuelve solo a su estación o se carga sobre una patineta?");
  }
  if (p.note === "cooling")
    out.push("¿Buscas un ventilador convencional o un equipo que enfríe con agua o hielo?");
  if (p.pink)
    out.push(
      "El inventario no confirma la disponibilidad en rosado. Hay que verificar el color antes de cerrar el pedido.",
    );
  if (p.comas && cards.length)
    out.push(
      "Para cotizar el delivery a Comas, ¿cuántas unidades necesitas y por qué zona sería la entrega? El costo y la cobertura se verifican antes del pago.",
    );
  else if (p.groups.length === 1 && p.groups[0].kind === "speakers")
    out.push("¿Te interesa uno de estos parlantes o viste otro modelo?");
  else if (
    !p.note &&
    !p.screenSizes &&
    !p.requestedInches &&
    !p.formal &&
    p.groups.length === 1 &&
    !["desktop_robot", "unknown"].includes(p.groups[0].kind) &&
    cards.length
  )
    out.push(p.groups[0].unavailable && cards.length === 1 ? alternativeQuestion :
      cards.length > 1 ? policy.tone === "formal" ? "¿Cuál le interesa para su pedido?" : choiceQuestion :
      closingQuestion(policy,policy.tone === "formal" ? "¿Cuántas unidades le gustaría llevar?" : "¿Cuántas unidades te gustaría llevar?"));
  if (p.screenSizes) {
    for (const n of p.screenSizes)
      if (!cards.some((c) => inches(c.name) === n))
        out.push("De " + n + " pulgadas no tengo disponibilidad confirmada.");
    out.push(selected(policy,"screen") ? "¿Qué tamaño y presupuesto tienes en mente?" : "¿Qué tamaño te interesa más?");
  }
  if (p.requestedInches) out.push(cards.length > 1 ? "¿Cuál te interesa?" : "¿Te sirve esta medida?");
  if (p.formal) out.push(formalQuote);
  const body = out.join("\n");
  return body.length <= 1000 ? body : undefined;
}

export async function refreshResolution(ev: Evidence, p: Policy, load = currentOptions) {
  if (ev.resolution?.type === "catalogSearch") {
    if (ev.products.length || ev.resolution.groups.length || ev.medium) return;
    const text = await catalogSearchText(ev.resolution.catalogSearch, p);
    return text ? { text, evidence: ev } : undefined;
  }
  if (ev.resolution?.guidance) {
    if (ev.resolution.type !== "ask" || ev.products.length || ev.resolution.groups.length || ev.medium) return;
    const text = await guidanceText(ev.resolution.guidance, p);
    return text ? { text, evidence: ev } : undefined;
  }
  if (ev.resolution?.type === "webOrder") {
    if (!p.enabled || !ev.resolution.order || ev.products.length) return;
    const text = await refreshOrder(ev.resolution.order);
    return text ? { text, evidence: ev } : undefined;
  }
  const unavailable = ev.resolution?.groups.flatMap(g => g.unavailable ? [g.unavailable] : []) ?? [];
  if (unavailable.length && !(await stillUnavailable(unavailable))) return;
  const cards = ev.products.length ? await load(ev.products) : [];
  const comparison = ev.resolution?.comparedWith;
  if (comparison) {
    const [other] = await load([comparison]);
    if (!other || other.id !== comparison.id || other.code !== comparison.code ||
        other.name !== comparison.name || other.stockUnits < 1 || other.unitPriceValue !== comparison.price) return;
  }
  const text = resolutionText(ev, cards, p);
  if (!text) return;
  const photo = ev.resolution?.photos;
  const products = ev.products.map((r, i) => ({
    ...r,
    price: cards[i].unitPrice,
    stock: cards[i].stockUnits,
    // Old WhatsApp drafts can have a valid model but no attachment. Rebuild
    // optional photos from the current record, keeping explicit requests strict.
    photo: photo ? r.photo : p.matchPhoto && ev.photoIntent !== "avoid" && !r.omitted
      ? primaryPhoto(cards[i]) : null,
  }));
  if (
    photo &&
    products.some(
      (r, i) =>
        !r.photo ||
        !cards[i].catalogPhotos?.includes(r.photo) ||
        catalogPhotoCode(r.photo) !== r.code ||
        cards[i].artwork?.conflict ||
        ev.products[i].price !== cards[i].unitPrice,
    )
  )
    return;
  return { text, evidence: { ...ev, products } };
}

export function catalogSearchSubject(raw: string) {
  if (protectedInquiry(raw) || /\d/.test(raw) || photoIntent(raw) !== "normal" || !galleryQuery(raw)) return;
  const subject = webBrowseSubject(normalizeRequest(raw));
  if (!subject || !catalogFamilyKey(subject)) return;
  const terms = productQueryTerms(subject);
  if (terms.length >= 2 && terms.length <= 8) return terms.join(" ");
}

async function catalogSearchText(search: SalesPlan["catalogSearch"], policy: Policy) {
  if (!search || !policy.enabled || !policy.interpretNames || policy.catalog === "advisor" ||
      policy.training?.behavior?.clarification === "review" || search.corrected === search.requested ||
      catalogFamilyKey(search.corrected) !== catalogFamilyKey(search.requested)) return;
  if (!await hasAvailableStorefrontSearchResults(search.corrected).catch(() => false)) return;
  return "Puedes ver las opciones disponibles aquí:\n" + catalogStoreSearchUrl(search.corrected);
}

export async function correctedCatalogSearch(raw: string, policy: Policy, load = identities) {
  if (!policy.enabled || !policy.interpretNames || policy.catalog === "advisor" ||
      policy.training?.behavior?.clarification === "review") return;
  const requested = catalogSearchSubject(raw);
  if (!requested) return;
  const catalogSearch = { requested, corrected: resolveCatalogQuery(requested, await load()) };
  if (catalogSearch.requested === catalogSearch.corrected ||
      catalogFamilyKey(requested) !== catalogFamilyKey(catalogSearch.corrected)) return;
  // A title may match the gallery even when the public search URL has no results.
  // Only the verified storefront search may produce a link.
  return { text: await catalogSearchText(catalogSearch, policy), catalogSearch };
}

function delayNotice(policy:Policy){
  return selected(policy,"delay") ? "Gracias por tu paciencia. " + delayReply : delayReply;
}
const dispatchFollowUpText =
  "Gracias por la información del envío. Para confirmar el estado o la hora de entrega, el equipo de despachos debe revisar tu compra. No hace falta que vuelvas a enviar la captura ni datos de pago.";

function followsDispatch(turns: Turn[], batch: Turn[], raw: string, history: number) {
  if (!batch.length || !history || !albumFiles(batch)) return false;
  const context = turns.slice(batch.length, history + 1);
  const q = normalizeRequest(raw);
  const hasImage = batch.some((t) => t.media);
  if (
    !(hasImage && (!q || /^(?:aqui|ahi|esta|este|aqui esta|es este|te envio la captura|adjunto)$/.test(q))) &&
    !/^(?:(?:es|era) )?(?:un |el |mi )?consolidado(?: de \d{1,3} (?:productos?|articulos?))?$/.test(q)
  )
    return false;
  for (const t of context) {
    if (
      t.status === "deleted" ||
      t.status === "failed" ||
      turns[0].createdAt.getTime() - t.createdAt.getTime() > 2 * windowMs
    )
      return false;
    const s = words(t.content);
    if (
      t.direction === "OUTBOUND" &&
      /\b(?:numero de pedido|referencia de (?:la|tu) compra|revisar el despacho|equipo de despachos|hora de entrega confirmada)\b/.test(
        s,
      )
    )
      return true;
    // A reply asking about the picture itself may sit between the request
    // for a reference and the shopper's explanation of that reference.
    if (t.direction === "OUTBOUND" && !(t.astraReply && s.includes("no pude identificar el modelo")))
      return false;
    if (t.direction === "INBOUND" && !t.media) return false;
  }
  return false;
}

import {pricePrompt,locationQuestion,hoursQuestion} from "./astra-commerce";
import {priority,closingQuestion} from "./astra-training";
import {quoteSubject,bulkHeadset,recentOfferContext} from "./astra-sales-context";
import {sellingPoint} from "./astra-selling-points";
import {verifiedDetails} from "./astra-question";
import {resumeQuote} from "./astra-brief-offer";
export async function resolveSales(
  channel: AstraChannel,
  conversationId: string,
  turns: Turn[],
  policy: Policy,
  io: Omit<typeof sources, "semantic"> & Partial<Pick<typeof sources,"semantic">> = sources,
) {
  if (!policy.enabled || !turns.length) return;
  const order = channel === "WEB" && orderContext(conversationId, turns, policy.history);
  if (order) {
    const evidence: Evidence = {
      writer: "Carrito web", reason: "Detalle del pedido recibido", history: policy.history,
      resolution: { type: "webOrder", groups: [], order: order.ref }, products: [],
    };
    const text = order.ref.topic === "payment" || order.ref.topic === "methods" || order.recheck
      ? await refreshOrder(order.ref) : await orderAnswer(order.order, order.ref.topic, io);
    return text ? { status: 200 as const, text, evidence } : undefined;
  }
  const batch = inquiryTurns(turns, policy.history);
  const sourceText = batch.map(plainCustomer).join(" ").trim();
  if (policy.rules.some((r) => (" " + words(sourceText) + " ").includes(" " + words(r.phrase) + " "))) return;
  const formal = channel !== "WHATSAPP" ? quotationQuery(sourceText) : undefined;
  const writtenModel=normalizeRequest(sourceText).replace(/^(?:este|ese|esta|esa) /,"");
  let namedAfterImage:Row|undefined;
  if(policy.interpretNames && policy.images && batch.length===2 &&
    batch[0].media?.kind==="image" && !plainCustomer(batch[0]).trim() && !batch[1].media &&
    (batch[0].media.images?.length??1)<=1 && !batch.some(t=>t.productContextCode) && !formal &&
    !protectedInquiry(sourceText) && writtenModel && !/[<>$@:/]/.test(sourceText)){
    const inventory=await io.identities();
    const constraint=catalogConstraint(writtenModel);
    const row=constraint?.kind==="robot"?namedRobot(constraint.model,inventory):unavailableByName(writtenModel,inventory);
    if(row && row.stockUnits<=0 && safeTitle(row) && !isAdultAssistantProduct(row))namedAfterImage=row;
  }
  let canonical=policy.interpretNames && (namedAfterImage || (batch.length<=3 && batch.every(t=>!t.media && !t.productContextCode && plainCustomer(t).trim())))
    ? (quoteSubject(sourceText) ?? (bulkHeadset(sourceText) ? "precio de auriculares p9" : undefined)) : undefined;
  if(!formal && canonical==="precio de scooter navee kids"){
    const candidates=(await io.identities()).filter(p=>{
      const name=words(p.name);
      return p.stockUnits>0 && /\bscooter\b/.test(name) && /\bnavee kids\b/.test(name) &&
        !/\b(repuesto|funda|cargador|soporte|rueda|bateria|casco|para scooter)\b/.test(name);
    });
    if(candidates.length===1)canonical="precio de "+candidates[0].code;
  }
  const raw = formal ?? canonical ?? sourceText;
  const serviceQuery=normalizeRequest(raw);
  const standalone=!batch.some(t=>t.media||t.productContextCode) && !protectedInquiry(raw);
  if(standalone && (locationQuestion(serviceQuery)||hoursQuestion(serviceQuery))){
    const {serviceText}=await import("./astra-bundle");
    const {draftServices}=await import("./whatsapp-draft");
    const text=await serviceText(locationQuestion(serviceQuery)?"location":"hours",draftServices,policy);
    if(text&&!text.startsWith("Necesito "))return {status:200 as const,text,evidence:{
      writer:"Atención de la tienda",reason:"Información verificada de la tienda",products:[],history:policy.history
    } as Evidence};
    return;
  }
  const plain = policy.interpretNames && !formal && batch.length > 0 && batch.every(t => !t.media && !t.productContextCode);
  const memory = plain && batch.length===1 && policy.training?.behavior?.clarification!=="review"
    ? recallCommercial(turns,policy.history) : undefined;
  const info = !memory && !batch.some((t) => t.media) &&
    (channel === "WHATSAPP" ? shoppingInquiry(raw, policy) : serviceInquiry(raw, policy));
  if (info)
    return {
      status: 200 as const,
      text: info,
      evidence: {
        writer: "Atención de la tienda",
        reason: "Información verificada de la tienda",
        products: [],
        history: policy.history,
      } as Evidence,
    };
  if (protectedInquiry(raw)) return;
  if (channel !== "WHATSAPP" && followsDispatch(turns, batch, raw, policy.history)) {
    return {
      status: 200 as const,
      text: dispatchFollowUpText,
      evidence: {
        writer: "Atención de la tienda",
        reason: "Continuación del despacho",
        history: policy.history,
        products: [],
        resolution: { type: "dispatchFollowUp", groups: [], visual: batch.some((t) => !!t.media) },
      } as Evidence,
    };
  }
  if (delayedDelivery(raw) && channel !== "WHATSAPP") {
    const visual = batch.some((t) => !!t.media);
    return {
      status: 200 as const,
      text: delayNotice(policy),
      evidence: {
        writer: "Atención de la tienda",
        reason: "Seguimiento de despacho por verificar",
        history: policy.history,
        products: [],
        resolution: { type: "delay", groups: [], visual },
      } as Evidence,
    };
  }
  const q = normalizeRequest(raw);
  const codeReply = plain && !memory && batch.length===1 && policy.training?.behavior?.clarification!=="review"
    ? pendingCode(turns,policy.history) : undefined;
  if(memory || codeReply){
    const inventory=await io.identities();
    const state=memory ?? codeReply!.memory;
    if(codeReply && codeReply.code.toUpperCase()!==codeReply.input &&
       (selected(policy,"literal") || inventory.some(r=>[r.code,r.externalCode].some(c=>
         c?.replace(/[()]/g,"").trim().toUpperCase()===codeReply.input))))return;
    const candidates=state.options.flatMap((code,i)=>{
      const item=offeredItem(code,inventory);
      return item && item.code===code && (!state.ids || state.ids[i]===item.id) &&
        sellable(item) && !isAdultAssistantProduct(item) ? [item] : [];
    });
    const cards=(await io.currentOptions(candidates)).filter(c=>!c.artwork?.conflict &&
      (!codeReply || candidates.some(r=>r.id===c.id && r.code===c.code && r.name===c.name)));
    if(codeReply && !cards.some(c=>c.code===codeReply.code))return;
    const next=codeReply ? advanceCommercial({...state,selected:codeReply.code,
      ids:state.ids??state.options.map(code=>candidates.find(r=>r.code===code)?.id??"")},"precio",cards)
      : advanceCommercial(state,raw,cards);
    if(next){
      const shown=cards.filter(c=>next.visible.includes(c.code));
      const evidence:Evidence={writer:"Datos verificados de la tienda",reason:"Continuación de la selección comercial",
        history:policy.history,photoIntent:"avoid",resolution:{type:"products",commercial:next,
          groups:shown.length?[{kind:"code",codes:next.visible}]:[]},
        products:shown.map(({id,code,name,unitPrice,stockUnits})=>({id,code,name,price:unitPrice,stock:stockUnits,photo:null}))};
      const text=resolutionText(evidence,shown,policy);
      if(text)return {status:200 as const,text,evidence};
    }
  }
  // A reply to a quantity question must never open a new product search.
  const units = plain && batch.length === 1 ? pendingUnits(turns, policy.history) : undefined;
  if (units) {
    const evidence: Evidence = {
      writer: "Datos verificados de la tienda", reason: "Cantidad del modelo seleccionado",
      history: policy.history, photoIntent: "avoid", products: [],
    };
    const item = units.code && offeredItem(units.code, await io.identities());
    // Ambiguous legacy aliases (e.g. BT23 and (BT23)) require review.
    if (units.code && !units.id && !item) return;
    if (item && (!units.id || (units.id === item.id && units.code === item.code)) &&
        sellable(item) && !isAdultAssistantProduct(item)) {
      const { id, code, name } = item;
      const quote = await refreshResolution({
        ...evidence, products: [{ id, code, name, price: "", photo: null }],
        resolution: { type: "products", groups: [{ kind: "code", codes: [code] }],
          brief: { query: code, quantity: units.quantity, ...(units.shipping ? { fulfillment: "shipping" } : {}) } },
      }, policy, io.currentOptions);
      if (quote) return { status: 200 as const, ...quote };
    }
    evidence.resolution = { type: "ask", groups: [], clarifyProduct: "quantityModel" };
    const text = resolutionText(evidence, [], policy);
    return text ? { status: 200 as const, text, evidence } : undefined;
  }
  if (io===sources && plain && batch.length===1 && !batch[0].unverifiedAttachment) {
    const learned=await approvedLesson(channel,sourceText,policy);
    if (learned) return lessonReply(learned,sourceText,policy);
  }
  const corrected = plain && batch.length === 1 && !batch[0].unverifiedAttachment
    ? await correctedCatalogSearch(raw, policy, io.identities) : undefined;
  if (corrected?.text) {
    return { status: 200 as const, text: corrected.text, evidence: {
      writer: "Ficha del catálogo", reason: "Búsqueda corregida en el catálogo", history: policy.history,
      resolution: { type: "catalogSearch", groups: [], catalogSearch: corrected.catalogSearch }, products: [],
    } as Evidence };
  }
  const writtenOnly = plain && channel === "MESSENGER" ? writtenTopic(batch) : undefined;
  const guidance = writtenOnly === "hours" || writtenOnly === "promotion" ? writtenOnly :
    plain && batch.every(t => plainCustomer(t).trim()) ? guidanceFor(q, turns, batch.length, policy.history) : undefined;
  if (guidance) {
    const evidence: Evidence = {
      writer: "Atención de la tienda", reason: "Continuación verificada", history: policy.history,
      resolution: { type: "ask", guidance, writtenOnly, groups: [] }, products: [], photoIntent: "avoid",
    };
    const text = await guidanceText(guidance, policy);
    return text ? { status: 200 as const, text, evidence } : undefined;
  }
  const prior = fromContext(turns, batch, policy.history);
  let contents = policy.interpretNames && !formal && batch.length && batch.every(t => !t.media && plainCustomer(t))
    ? contentsInquiry(raw) ?? (batch.length === 1 && !turns[0].productContextCode
      ? contentsChoiceReply(q, turns, policy.history) : undefined) : undefined;
  // Join only a split quantity and its unit. Keep both originals in the
  // dispatch digest, and don't shift a product or an attachment out of view.
  const splitQuantity = batch.length === 2 && batch.every(t => !t.media && !t.productContextCode) &&
    /^[1-9]\d{0,2}$/.test(batch[0].content.trim()) && /^(?:unidades|unidad|unds?|uds?|piezas?)$/.test(normalizeRequest(batch[1].content));
  const reminder = batch.length === 2 && batch.every(t => !t.media && !t.productContextCode) &&
    /^[1-9]\d{0,2}$/.test(batch[0].content.trim()) && /^[?¿]{1,5}$/.test(batch[1].content.trim());
  const joined = splitQuantity || reminder;
  const reply = (policy.interpretNames && !formal && !turns[0].productContextCode && (batch.length === 1 || joined) && !batch[0].media
    ? offerReply(q, joined ? [{ ...turns[0], content: raw }, ...turns.slice(2)] : turns, policy.history - Number(joined))
    : undefined) ?? (policy.interpretNames && !formal ? resumeQuote(turns,policy.history,batch.length) : undefined);
  const pair = !formal && !reply && !contents && policy.interpretNames && policy.products >= 2 &&
    batch.every(t => !t.media && !t.productContextCode) ? pairReply(q, raw, turns, batch.length, policy.history) : undefined;
  const directCatalog = plain ? catalogRequest(q) : undefined;
  if (directCatalog && (policy.catalog === "advisor" || /\d[.,]\d|[+@<>]|\d\s*[-/]\s*\d/.test(raw))) return;
  const followUp = !directCatalog && !formal && !reply && !contents && !pair && policy.interpretNames && batch.length &&
    batch.every(t => !t.media && !t.productContextCode) ? followUpRequest(q, turns, batch.length, policy.history) : undefined;
  const alternatives = !directCatalog && channel !== "WHATSAPP" && !formal && !reply && !contents && !pair && !followUp
    ? await findAlternatives(turns, batch, policy, io.identities)
    : undefined;
  let plan: SalesPlan | undefined,
    rows: Row[] = [];
  const recall=plain && !reply && !contents && !pair && !directCatalog && batch.length<=3 &&
    batch.every(t=>!t.unverifiedAttachment && plainCustomer(t).trim()) &&
    !policy.rules.some(r=>(" "+words(raw)+" ").includes(" "+words(r.phrase)+" ")) ?
    recentOfferContext(turns,policy.history,batch.length,raw) : undefined;
  // The buyer supplied the model independently. Keep the attachment in the
  // batch digest, but make no claim about what is depicted in it.
  let files = namedAfterImage ? [] : albumFiles(batch);
  // Only bridge our own automatic response. Never use an unrelated
  // recommendation in place of the buyer's actual attachments.
  const subjects = [...new Set(q.match(/\b(?:alexa|robot|consola|sarten)\b/g) ?? [])];
  const countRequest =
    /\b(?:esos|estos|los|las|esas|estas) (2|3|4|5|dos|tres|cuatro|cinco) (?:productos|modelos|fotos|articulos)\b/.exec(
      q,
    );
  const numberWords: Record<string, number> = { dos: 2, tres: 3, cuatro: 4, cinco: 5 };
  const count =
    countRequest && !alternatives && photoIntent(q) !== "request"
      ? (numberWords[countRequest[1]] ?? Number(countRequest[1]))
      : 0;
  const related =
    subjects.length > 0 &&
    q
      .split(" ")
      .every((t) =>
        /^(?:y|precio|precios|del|de|el|la|alexa|kids|robot|mascota|consola|sarten|cuanto|cuesta|esta|los|productos|esos|estos|[2-5]|por|favor)$/.test(
          t,
        ),
      );
  // An explicit answer to a product question or a switch to a different
  // family starts a new search. Keep new files and explicit album references.
  const preceding = turns[batch.length];
  const newSubject = followUp && subjects.length && preceding?.astraReply &&
    (requestedProduct(preceding.content) || (/\([a-z0-9_-]+\) (?:·|a) S\//i.test(preceding.content) &&
      !subjects.some(subject => words(preceding.content).split(" ").includes(subject))));
  const follows = files?.length === 0 && preceding?.astraReply && (count > 0 || (related && !newSubject));
  if (follows) {
    const previous: Turn[] = [];
    for (const t of turns.slice(batch.length, Math.min(13, policy.history * 2 + 1))) {
      if (
        turns[0].createdAt.getTime() - t.createdAt.getTime() > windowMs ||
        t.status === "deleted" ||
        t.status === "failed"
      )
        break;
      if (t.astraReply) continue;
      if (
        !validCustomer(t) ||
        previous.length + batch.length >= policy.history + 1 ||
        protectedInquiry(plainCustomer(t)) ||
        /\b(?:olvida|otro producto|cambiando de tema|nueva consulta)\b/.test(words(t.content))
      )
        break;
      previous.push(t);
      if (count && (albumFiles(previous)?.length ?? 0) >= count) break;
    }
    files = albumFiles(previous.reverse());
  }
  if (!files || (count && files.length !== count)) return;
  if (files.length && /\b(?:fotos?|imagenes?)\b/.test(q) && wantsPhotos(q)) return;
  const explicitModel = plain && !reply && !directCatalog && !pair && !contents && !recall &&
    !alternatives && !followUp && batch.length <= 2 && batch.every(t => !t.unverifiedAttachment) &&
    policy.training?.behavior?.clarification !== "review"
    ? modelInquiry(sourceText) ?? (batch.length === 1 ? pendingModel(turns, policy) : undefined) : undefined;
  if(recall && recall.codes.length<=policy.products && (recall.goal!=="photo" || policy.matchPhoto)){
    const inventory=await io.identities();
    for(const code of recall.codes){
      const item=offeredItem(code,inventory);
      if(!item || !safeTitle(item) || isAdultAssistantProduct(item))return;
      if(!sellable(item)){
        if(recall.codes.length!==1 || item.stockUnits>0)return;
        plan={type:"products",groups:[unavailableGroup(item)]};
        break;
      }
      rows.push(item);
    }
    if(!plan){
      const quantity=rows.length===1?recall.quantity:undefined;
      plan={type:"products",groups:[{kind:"code",codes:rows.map(r=>r.code)}],
        ...(quantity?{brief:{query:rows[0].code,quantity}}:{recall:recall.goal}),
        photos:recall.goal==="photo"};
    }
  } else if(namedAfterImage){
    plan={type:"products",visual:true,groups:[unavailableGroup(namedAfterImage)]};
  } else if (files.length) {
    const caption = !follows && !formal ? photoCaption(q, raw) : undefined;
    const photoContents = !follows && !formal && files.length === 1 && policy.interpretNames
      ? contentsInquiry(raw) : undefined;
    const box = photoContents && !photoContents.subject && !photoContents.quantity &&
      (!photoContents.possession || photoContents.part) ? photoContents : undefined;
    if ((caption?.quantity || caption?.correction || caption?.confirm) && files.length !== 1) return;
    if (!caption?.quantity && /\b\d+ (?:unidades|unidad|unds?|uds?)\b/.test(q)) return;
    if (
      !policy.images ||
      (q &&
        !follows && !caption && !box &&
        !/\b(?:precios?|cuanto|costo|vale|cotizar|cotizacion formal|comprar|stock|disponible|tiene|tienen|quiero|cuentan con|tendran|tendra)\b/.test(
          q,
        ))
    )
      return;
    if (
      (!box && /\b(?:incluye|trae|viene con)\b/.test(q)) ||
      /\b(?:garantia|reparar|funciona|caracteristicas|compatib\w*|cuanto demora|envios?|horario|direccion|catalogo|oferta|descuento|talla|promocion|cuotas|original|medidas|reclamos?|queja|abono|deposite|transferi|cancelacion)\b/.test(
        q,
      )
    )
      return;
    const observations: (Observation | null)[] = [];
    for (let n = 0; n < files.length; n += 2) {
      observations.push(
        ...(await Promise.all(
          files.slice(n, n + 2).map((f) => io.observePhoto(channel, conversationId, f.turn, f.id)),
        )),
      );
    }
    if (observations.some((o) => !o || o.scene === "unrelated")) return;
    const single = observations.length === 1 ? observations[0] : undefined;
    // A legible reference in the shopper's text must not be overwritten
    // by a different one on the picture, even for a simple price request.
    const references = raw.match(/\b[a-z]{1,6}\d{2,6}(?:[-_][a-z0-9]{1,16})*\b/gi);
    if (references?.some(ref => !observations.some(o => o &&
      (imageCodeKey(o.sku) === imageCodeKey(ref) || (" " + words(o.model) + " ").includes(" " + words(ref) + " "))))) return;
    if (caption?.family && !observations.some(o => o && photoFamily(o.noun) === caption.family)) return;
    if (caption?.model && (!single || words(single.model) !== caption.model)) return;
    if (
      !caption?.confirm && !box && /\b(?:parlante|camara|auricular|televisor|tablet|ventilador|microfono|reloj|cargador|plancha|zapatilla|celular)s?\b/.test(
        q,
      )
    ) {
      const types = [
        ...q.matchAll(
          /\b(parlante|camara|auricular|televisor|tablet|ventilador|microfono|reloj|cargador|plancha|zapatilla|celular)s?\b/g,
        ),
      ];
      if (types.some(([, type]) => !observations.some((o) => o && words(o.noun) === type))) return;
    }
    const catalog = await io.identities();
    rows = catalog.filter(sellable);
    plan = {
      type: "products",
      groups: [],
      visual: true,
      ...(formal ? { formal: true } : {}),
      bulk: bulk(q),
      comas: /\b(?:a|en|para) comas\b/.test(q),
    };
    const families: Record<string, Observation["category"]> = {
      alexa: "kids_sphere",
      robot: "desktop_robot",
      consola: "red_stick",
      sarten: "pan",
    };
    const requested = subjects.map((s) => families[s]);
    if (follows && requested.some((f) => !observations.some((o) => o?.category === f))) return;
    for (const obs of observations) {
      if (!obs) return;
      if (follows && requested.length && !count && !requested.includes(obs.category)) continue;
      if (single && obs.scene === "several") {
        plan.clarifyPhoto = "several";
        plan.groups.push({ kind: "unknown", codes: [] });
        continue;
      }
      const noun = photoFamily(obs.noun);
      if (single && !q && !follows && !formal && batch.length === 1 && policy.interpretNames &&
          policy.training?.behavior?.clarification !== "review" &&
          obs.category === "other" && !obs.reel && !obs.comparison && !obs.scene) {
        const pending = pendingModel(turns, policy, true);
        if (pending) {
          const matches = modelCandidates(pending, catalog, !selected(policy, "literal"));
          const item = matches.length === 1 ? matches[0] : undefined;
          if (item && safeTitle(item) && !isAdultAssistantProduct(item) && !reviewedArtwork(item)?.conflict) {
            const printed = words(obs.model).split(" ").filter(Boolean);
            const consistent = (!obs.sku || obs.sku.toUpperCase() === item.code.toUpperCase()) &&
              modelFamily(item, noun) && compatiblePhotoStorage(obs, item.name) &&
              (!printed.length || matchesModel(item, { noun, terms: printed }));
            if (!consistent) {
              plan.clarifyPhoto = "conflict";
              plan.groups.push({ kind: "unknown", codes: [] });
            } else if (sellable(item)) {
              plan.groups.push({ kind: "code", codes: [item.code] });
              plan.modelQuery = pending;
              plan.brief = { query: item.code, quantity: pending.quantity };
            } else if (item.stockUnits <= 0) {
              plan.modelQuery = pending;
              plan.groups.push(unavailableGroup(item));
            } else return;
            continue;
          }
        }
      }
      // The published P101 artwork says 4x12 while the ERP title says 10x4.
      // Never silently sell either size from that card.
      if (single && obs.sku.trim().toUpperCase() === "P101" && /^parlante\b/.test(noun) &&
          catalog.some(r => r.code === "P101" && /\bparlante\b.*\b10 x4\b/.test(words(r.name)))) {
        plan.clarifyPhoto = "woofer";
        plan.groups.push({ kind: "unknown", codes: [] });
        continue;
      }
      if (single && !follows && !box && !formal && !plan.bulk && !plan.comas && policy.interpretNames &&
          !caption?.quantity && !caption?.confirm && !caption?.model &&
          (!q || caption || /^(?:precio|cuanto cuesta|cuanto esta|cuanto vale|stock|disponible)$/.test(q))) {
        const previous = turns.slice(batch.length, batch.length + policy.history)
          .filter(t => t.direction === "OUTBOUND" && t.status !== "deleted" && t.status !== "failed" &&
            turns[0].createdAt.getTime() - t.createdAt.getTime() <= windowMs)
          .map(t => words(t.content)).join(" ");
        const choice = photoOption(obs, rows.filter(r => !isAdultAssistantProduct(r)).sort(priceOrder),
          previous, !!caption?.correction);
        if (choice) {
          plan.groups.push({ kind: "code", codes: [choice.code] });
          plan.brief = { query: choice.code, photoOption: choice.key, confirmPhoto: true };
          continue;
        }
      }
      const clarification = obs.sku || obs.model ? "conflict" : noun === "ventilador" ? "fan" :
        noun === "robot" ? "robot" : /^camara\b/.test(noun) ? "camera" : "label";
      if (single && (caption?.correction || (obs.reel === null && !obs.model && !obs.sku &&
          (clarification === "fan" || clarification === "robot" || clarification === "camera")))) {
        plan.clarifyPhoto = clarification;
        plan.groups.push({ kind: "unknown", codes: [] });
        continue;
      }
      // The comparison is a suggestion, never proof of stock, exact model
      // or contents. Recheck id, name, code, family and sale eligibility.
      if (single && obs.comparison && !obs.sku && !obs.model && obs.category === "other" && !formal && !bulk(q)) {
        const ref = obs.comparison;
        const candidate = rows.find(r => r.id === ref.id && r.code === ref.code && r.name === ref.name);
        if (candidate && !isAdultAssistantProduct(candidate) && samePhotoFamily(obs.noun, candidate.name) &&
            compatiblePhotoStorage(obs, candidate.name)) {
          plan.groups.push({ kind: "code", codes: [candidate.code] });
          plan.brief = { query: candidate.code, confirmPhoto: true };
          continue;
        }
      }
      // A missed video match may still contain a complete printed model.
      // Never override a contradictory match from another reference.
      const readModel = single && obs.reel === null && obs.category === "other" && !!(obs.sku || obs.model) &&
        !formal && !bulk(q) && photoCandidates(obs, catalog).length === 1;
      if (obs.reel !== undefined && !readModel) {
        const group = reelGroup(obs, catalog);
        plan.groups.push(group);
        if (single && group.codes.length === 1 && !group.unavailable) {
          if (box) contents = box;
          else if (caption?.quantity) plan.brief = { query: group.codes[0], quantity: caption.quantity };
        }
        continue;
      }
      let exact: Row[] | undefined;
      if (obs.sku || obs.model) {
        exact = photoCandidates(obs, catalog);
        if (exact.length === 1 && (exact[0].stockUnits <= 0 || !exact[0].isVisible) &&
            safeTitle(exact[0]) && !isAdultAssistantProduct(exact[0])) {
          plan.groups.push(unavailableGroup(exact[0]));
          continue;
        }
      }
      let found = obs.sku && exact ? exact.filter(sellable) : photoCandidates(obs, rows);
      if (single && found.length === 1 && !formal && !bulk(q) && !plan.comas &&
          obs.category !== "desktop_robot" && obs.category !== "kids_sphere") {
        const item = found[0];
        const confirmPhoto = !!(readModel || caption?.confirm || (!obs.sku && exact?.length !== 1));
        if (confirmPhoto || caption?.quantity)
          plan.brief = { query: item.code, confirmPhoto, quantity: confirmPhoto ? undefined : caption?.quantity };
        else if (box) contents = box;
      }
      if (
        !found.length &&
        obs.category === "other" &&
        words(obs.noun) === "camara" &&
        !obs.sku &&
        !obs.model &&
        files.length === 1 &&
        /\b(?:este|ese) modelo\b/.test(q)
      ) {
        const previous = turns[batch.length];
        const last =
          previous?.direction === "OUTBOUND" &&
          previous.status !== "failed" &&
          previous.status !== "deleted" &&
          turns[0].createdAt.getTime() - previous.createdAt.getTime() < windowMs
            ? words(previous.content)
            : "";
        const earlier = rows.filter((r) => codeIn(r, last) && hasCamera(words(r.name)));
        if (earlier.length === 1 && /\b(?:camara|infantil)\b/.test(last)) {
          found = earlier;
          plan.note = "cameraExample";
          plan.bulk = bulk(last) || bulk(prior);
        }
      }
      const kind = found.length || obs.category === "starlink_mini" ? obs.category : "unknown";
      if (single && kind === "unknown" && obs.category !== "unknown" && !formal) {
        plan.clarifyPhoto = clarification;
      }
      if (found.length > 5 || (/^(?:red_stick|pan|other)$/.test(kind) && found.length !== 1)) return;
      plan.groups.push({ kind, codes: found.sort(priceOrder).map((r) => r.code) });
    }
    if (
      !plan.clarifyPhoto && plan.groups.every((g) => g.kind === "unknown") &&
      q &&
      !/\b(?:modelo|productos?|cuanto|precio|stock|disponible|tienen?|cuentan con|cotizacion formal)\b/.test(
        q,
      )
    )
      return;
    if (
      !plan.clarifyPhoto && subjects.some(
        (s) =>
          !plan?.groups.some(
            (g) =>
              g.kind === families[s] ||
              g.codes.some((code) =>
                rows.some((r) => r.code === code && (" " + words(r.name) + " ").includes(" " + s + " ")),
              ),
          ),
      )
    )
      return;
  } else if (pair) {
    const inventory = await io.identities();
    for (const code of pair.codes) {
      const item = offeredItem(code, inventory);
      if (!item || item.code !== code || !sellable(item) || isAdultAssistantProduct(item)) return;
      rows.push(item);
    }
    plan = { type: "products", pair, groups: [{ kind: "code", codes: pair.codes }] };
  } else if (contents) {
    const inventory = await io.identities();
    const match = contentsProduct(contents, turns, batch.length, policy.history, inventory);
    if (!match) {
      if (contents.possession && !contents.subject) return;
      if (contents.subject && !contents.quantity && !contents.part) {
        rows = contentsChoices(contents.subject, inventory.filter(r => sellable(r) && !isAdultAssistantProduct(r)), policy.products);
      }
      plan = rows.length
        ? { type: "products", groups: [{ kind: "code", codes: rows.map(r => r.code) }], contents: "choose" }
        : { type: "products", groups: [], contents: "clarify" };
    } else {
      if (!safeTitle(match) || isAdultAssistantProduct(match)) return;
      if (sellable(match)) {
        rows = [match];
        plan = { type: "products", groups: [{ kind: "code", codes: [match.code] }] };
      } else if (!match.isVisible || match.stockUnits <= 0) {
        plan = { type: "products", groups: [unavailableGroup(match)] };
      }
    }
  } else {
    const catalog = catalogKind(raw);
    const contextCode = turns[0]?.productContextCode;
    const sizes = requestedScreens(q, turns, batch.length, policy.history);
    const constraint = !alternatives && !sizes && !catalog && !formal && !contextCode
      ? catalogConstraint(raw) : undefined;
    const brief = policy.interpretNames && !alternatives && !sizes && !catalog && !formal && !contextCode && !constraint
      ? briefInquiry(q, prior) : undefined;
    const attributes = policy.interpretNames && !brief && !reply && !alternatives && !sizes && !catalog && !formal && !contextCode && constraint?.kind !== "robot"
      ? attributeRequest(directCatalog?.subject ?? raw) : undefined;
    const last = turns[batch.length];
    const lastAnswer = last?.astraReply && last.direction === "OUTBOUND" && last.status !== "failed" &&
      last.status !== "deleted" && turns[0].createdAt.getTime() - last.createdAt.getTime() <= windowMs
      ? words(last.content) : "";
    const preference = !directCatalog && policy.interpretNames && !contextCode && !formal && !reply && !sizes && !alternatives
      ? customerPreference(q, lastAnswer, lastAnswer ? prior : "") : undefined;
    const inventory = !alternatives && (explicitModel || followUp || preference || attributes || brief || reply || constraint || /\d/.test(q) ||
      (plain && q.split(" ").length>=3)) ? await io.identities() : [];
    // Filter before ranking so a cheaper disputed item cannot hide the
    // next valid match. Recheck the live card again in resolutionText.
    const available = brief || attributes || preference || followUp
      ? inventory.filter(r => sellable(r) && !isAdultAssistantProduct(r) && !reviewedArtwork(r)?.conflict) : [];
    const resume = followUp && (followUp.kind !== "photos" || policy.matchPhoto)
      ? followUpSelection(followUp, available.sort(priceOrder), inventory, policy.products) : undefined;
    const preferenceItems = preference && (!preference.catalog || policy.catalog !== "advisor")
      ? preferenceOptions(preference, available.sort(priceOrder), selectedPreferenceLimit(policy)) : [];
    const offer = brief ? (!brief.catalog || policy.catalog !== "advisor") && briefOptions(brief, available, policy.products) :
      attributes && attributeOptions(attributes, available, policy.products, inventory);
    const reference = policy.interpretNames && !contextCode && !formal && !alternatives && !constraint && !reply && !sizes && !offer &&
      /\d/.test(q) ? salesReference(raw, q, inventory) : undefined;
    // A split serial can resemble a phone number to the redactor. Only use
    // a complete local SKU match, without forwarding the original text.
    const serial = /\b[a-z]{1,5}\d{4,6}-\d{2,5}\b/i.test(raw) && catalogCode(raw, inventory);
    const exact = serial && inventory.find(r => r.code.toLowerCase() === serial);
    const unavailable = !constraint && !exact && inventory.length ? unavailableByName(q, inventory) : undefined;
    const models = explicitModel && !constraint && !sizes && !reference && !exact
      ? modelCandidates(explicitModel, inventory, !selected(policy, "literal")) : [];
    if (reply) {
      let item = offeredItem(reply.code, inventory);
      if (!item || !safeTitle(item) || isAdultAssistantProduct(item)) return;
      let comparedWith: SalesPlan["comparedWith"];
      if (reply.compareWith) {
        const other = offeredItem(reply.compareWith, inventory);
        if (!other || !sellable(item) || !sellable(other) || isAdultAssistantProduct(other) ||
            Number(item.unitPrice) === Number(other.unitPrice)) return;
        const higher = Number(item.unitPrice) < Number(other.unitPrice) ? other : item;
        if (higher === item) item = other;
        comparedWith = { id: higher.id, code: higher.code, name: higher.name, price: Number(higher.unitPrice) };
      }
      if (sellable(item)) {
        rows = [item];
        plan = { type: "products", comparedWith, brief: { query: item.code, quantity: reply.quantity, fact: reply.fact,
          chosenPower: reply.chosenPower, chosenVariant: reply.chosenVariant, fulfillment: reply.fulfillment, wholesale: reply.wholesale,
          carton: reply.carton, destination: reply.destination },
          groups: [{ kind: "code", codes: [item.code] }] };
      } else if (!reply.fact && (!item.isVisible || item.stockUnits <= 0)) {
        plan = { type: "products", groups: [unavailableGroup(item)] };
      }
    } else if (resume?.unavailable) {
      if (!safeTitle(resume.unavailable) || isAdultAssistantProduct(resume.unavailable)) return;
      plan = { type: "products", previousOffer: true, groups: [unavailableGroup(resume.unavailable)] };
    } else if (resume?.items.length) {
      rows = resume.items;
      const textOnly = writtenOnly === "iceMaker" && followUp?.kind === "iceMaker";
      plan = { type: "products", followUp: textOnly ? "unreadablePhoto" : resume.lead, poolSize: resume.pool, photos: resume.photos,
        writtenOnly: textOnly ? writtenOnly : undefined,
        brief: { query: rows.length === 1 ? rows[0].code : undefined, alternative: resume.alternative,
          confirmPhoto: textOnly && rows.length === 1, explainedAlternative: !!resume.lead },
        groups: [{ kind: "code", codes: rows.map(r => r.code) }] };
    } else if (preference && preferenceItems.length) {
      rows = preferenceItems;
      plan = { type: "products", brief: { query: rows.length === 1 ? rows[0].code : preference.kind === "kidsTablet" ? "tablet kids" : "ventilador con humidificador",
        preference: preference.kind, wholesale: preference.wholesale, catalog: preference.catalog, alternative: preference.alternative },
        groups: [{ kind: "code", codes: rows.map(r => r.code) }] };
    } else if (reference) {
      const { item, printed } = reference;
      if (!safeTitle(item) || isAdultAssistantProduct(item)) return;
      if (sellable(item)) {
        rows = [item];
        plan = { type: "products", brief: { query: item.code, printed }, groups: [{ kind: "code", codes: [item.code] }] };
      } else if (item.stockUnits <= 0) {
        plan = { type: "products", groups: [unavailableGroup(item)] };
      }
    } else if (exact && sellable(exact)) {
      rows = [exact];
      plan = { type: "products", groups: [{ kind: "code", codes: [exact.code] }] };
    } else if (!offer && constraint && (constraint.kind === "inches" || policy.interpretNames)) {
      if (constraint.kind === "inches") {
        rows = measuredOptions(constraint, inventory.filter(sellable), policy.products);
        if (rows.length) plan = {
          type: "products", requestedInches: constraint.sizes,
          groups: [{ kind: "code", codes: rows.map(r => r.code) }],
        };
      } else {
        const item = namedRobot(constraint.model, inventory);
        if (!item && constraint.model === "emo" && !bulk(q)) {
          rows = emoModels(inventory.filter(r => sellable(r) && !isAdultAssistantProduct(r))).slice(0, Math.min(2, policy.products));
          if (rows.length) plan = { type: "products", brief: { query: "robot emo" },
            groups: [{ kind: "code", codes: rows.map(r => r.code) }] };
        } else if (item && safeTitle(item) && !isAdultAssistantProduct(item)) {
          if (sellable(item)) {
            rows = [item];
            plan = { type: "products", groups: [{ kind: "code", codes: [item.code] }], bulk: bulk(q) };
          } else if (!item.isVisible || item.stockUnits <= 0) {
            plan = { type: "products", groups: [unavailableGroup(item)], bulk: bulk(q) };
          }
        }
      }
    } else if (explicitModel && models.length) {
      if (models.some(r => !safeTitle(r) || isAdultAssistantProduct(r) || reviewedArtwork(r)?.conflict)) return;
      if (models.length === 1 && (models[0].stockUnits <= 0 || !models[0].isVisible)) {
        plan = { type: "products", modelQuery: explicitModel, groups: [unavailableGroup(models[0])] };
      } else if (models.every(sellable) && models.length <= Math.min(3, policy.products)) {
        rows = models;
        plan = { type: "products", modelQuery: explicitModel,
          brief: { query: rows.length === 1 ? rows[0].code : undefined,
            quantity: rows.length === 1 ? explicitModel.quantity : undefined },
          groups: [{ kind: "code", codes: rows.map(r => r.code) }] };
      } else if (models.length > 1) {
        plan = { type: "ask", groups: [], clarifyProduct: "variant" };
      } else return;
    } else if (offer) {
      rows = offer.items;
      const selected: ShortOffer = offer.offer;
      const showCatalog = directCatalog?.subject && selected.attributes && !selected.quantity && !selected.alternative;
      plan = { type: "products", brief: showCatalog ? { ...selected, catalog: true } : selected,
        groups: [{ kind: "code", codes: rows.map(r => r.code) }] };
    } else if (unavailable) {
      plan = { type: "products", groups: [unavailableGroup(unavailable)], bulk: bulk(q) };
    } else if (explicitModel?.noun && !constraint && !sizes && !exact && inventory.length) {
      plan = { type: "ask", groups: [], clarifyProduct: "unknownModel" };
    } else if (alternatives) {
      rows = alternatives.items;
      plan = {
        type: "alternatives",
        alternatives: alternatives.detail,
        groups: [{ kind: "code", codes: rows.map(r => r.code) }],
      };
    } else if (sizes && !contextCode) {
      rows = (await io.identities())
        .filter(
          (r) =>
            sellable(r) &&
            /\bpantalla interactiv[oa]\b/.test(words(r.name)) &&
            inches(r.name) >= 20 &&
            (!sizes.length || sizes.includes(inches(r.name))) &&
            !/\b(?:repuesto|protector|funda|cable|soporte para)\b/.test(words(r.name)),
        )
        .sort((a, b) => inches(a.name) - inches(b.name) || priceOrder(a, b));
      const first = sizes.flatMap((n) => rows.filter((r) => inches(r.name) === n).slice(0, 1));
      const options = [...new Set([...first, ...rows])]
        .slice(0, Math.max(policy.products, first.length))
        .sort((a, b) => inches(a.name) - inches(b.name) || priceOrder(a, b));
      if (options.length)
        plan = {
          type: "products",
          screenSizes: sizes,
          groups: [{ kind: "code", codes: options.map((c) => c.code) }],
        };
    } else if (
      channel === "WEB" &&
      contextCode &&
      /^(?:(?:me interesa|quiero ver|quiero|cuanto cuesta|precio|foto|fotos|imagen|stock|esta disponible)(?: de| del)?)?(?: ?(?:este|ese|el) (?:producto|modelo))?$/.test(
        q,
      ) &&
      q
    ) {
      const entry = (await io.identities()).find(r => r.code === contextCode);
      rows = entry && sellable(entry) ? [entry] : [];
      if (entry && (entry.stockUnits <= 0 || !entry.isVisible) && safeTitle(entry) && !isAdultAssistantProduct(entry))
        plan = { type: "products", groups: [unavailableGroup(entry)] };
      else if (rows.length === 1)
        plan = {
          type: "products",
          groups: [{ kind: "code", codes: [contextCode] }],
          photos: photoIntent(q) === "request",
        };
    } else if (catalog && policy.catalog !== "advisor") plan = { type: catalog, groups: [] };
    else if (policy.interpretNames && !contextCode && !formal && /^sigue vigente (?:esta|la|esa) promocion$/.test(q) &&
        !/ s \d/.test(lastAnswer))
      plan = { type: "ask", groups: [], clarifyProduct: "promotion" };
    else if (policy.interpretNames && !contextCode && !formal &&
        /^el producto del video es (?:sq )?monitor portatil para laptop extensor\b.*\bpor ahora esta agotado\b/.test(lastAnswer) &&
        /^(?:(?:esa parte )?no se cual elegir )?tengo una (?:laptop|portatil) (?:marca )?(?:dell|lenovo|hp|asus|acer)(?: quiero el extensor para (?:portatil|laptop)(?: no tienes? ahora)?(?: cual es el precio del extensor para (?:laptop|portatil))?)?$/.test(q))
      plan = { type: "ask", groups: [], clarifyProduct: "screenPorts" };
    else if (policy.interpretNames && !contextCode && !formal && lastAnswer === normalizeRequest(modelQuestion) &&
        /^(?:es (?:de )?)?(?:la )?marca (?:amazon|opalux|jbl|xiaomi|samsung|sony|lg|philips)(?: uhm)?$/.test(q))
      plan = { type: "ask", groups: [], clarifyProduct: "brand" };
    else if (policy.interpretNames && !contextCode && !formal && last && validCustomer(last) &&
        turns[0].createdAt.getTime() - last.createdAt.getTime() > windowMs && !protectedInquiry(plainCustomer(last)) &&
        /^(?:(?:tendra el precio )?puedo saber (?:el )?)?precio(?: con (?:delivery|envio))?$/.test(q))
      plan = { type: "ask", groups: [], clarifyProduct: q.includes(" con ") ? "delivery" : undefined };
    else if (policy.interpretNames && !contextCode && !formal && !sizes &&
        (!prior || isGreeting(prior) || prior.startsWith(normalizeRequest(astraGreeting))) &&
        /^(?:(?:les? )?quedan?|tienen|hay|busco|quiero) (?:de )?[1-9]\d{0,2} pulgadas$/.test(
          normalizeRequest(raw.replace(/(\d)\s*["″”]/g, "$1 pulgadas "))))
      plan = { type: "ask", groups: [], clarifyProduct: "inches" };
    else if (policy.interpretNames && !contextCode && !formal && !sizes && !/\b(?:solar|led|matrix)\b/.test(prior) &&
        /^(?:(?:ya )?(?:te |les? )?llego |tienen |busco |precio del )?(?:el )?panel portatil (?:de )?[1-9]\d{0,3}\s*(?:w|wats|whats|watts?|vatios?)(?: este)?$/.test(q))
      plan = { type: "ask", groups: [], clarifyProduct: "panel" };
    else if (isGreeting(q)) {
      plan = { type: "greeting", groups: [] };
      if (/\bled matrix\b/.test(prior)) {
        rows = (await io.identities()).filter(sellable);
        const previous = chooseText("este producto", prior, rows, 1);
        if (previous?.groups[0]?.kind === "panel") plan.groups = previous.groups;
      }
    } else if (
      (turns.length===batch.length && !contextCode && (priceRequest(q)==="precio" || /^que precio tienen?$/.test(q))) ||
      /^(?:(?:tendra|tienen|tienes|quisiera|quiero saber|me da|me das) )?(?:el |los )?precios? de (?:sus |los )?productos$/.test(
        q,
      ) &&
      !turns[batch.length]?.media
    )
      plan = { type: "ask", groups: [] };
    else if (
      /^(?:de )?(?:los |las )?(?:modelos? )?disponibles?$/.test(q) &&
      turns[batch.length]?.astraReply &&
      turns[batch.length]?.outgoingPhoto
    ) {
      rows = (await io.identities()).filter(sellable);
      plan = chooseText("este producto", prior, rows, policy.products);
      if (plan) plan.availabilityReply = true;
    } else if (
      /\b(?:camaras?|parlantes?|fotos?|imagen|imagenes|este|ese|esta|esa|ventilador(?:es)?|loona|jbl)\b/.test(
        q,
      )
    ) {
      rows = (await io.identities()).filter(sellable);
      const request =
        /^(?:(?:quisiera|quiero|puedo) ver (?:en )?)?(?:fotos?|imagen|imagenes)(?: (?:de )?(?:los |las )?(?:([1-5]) )?(?:modelos?|productos?|opciones))?(?: fotos?)?$/.exec(
          q,
        );
      if (request && turns[batch.length]?.astraReply) {
        const lastOffer = turns
          .slice(batch.length, batch.length + 6)
          .find((t) => !t.outgoingPhoto || /\bs\W*\d/i.test(t.content));
        if (
          lastOffer?.astraReply &&
          lastOffer.status !== "failed" &&
          lastOffer.status !== "deleted" &&
          turns[0].createdAt.getTime() - lastOffer.createdAt.getTime() < windowMs
        ) {
          const quoted = [
            ...new Set(
              lastOffer.content
                .match(/\b[A-Za-z]{1,5}\d{2,6}(?:-[A-Za-z0-9]+)?\b/g)
                ?.map((x) => x.toUpperCase()),
            ),
          ].filter((code) => rows.some((row) => row.code === code));
          if (
            quoted.length &&
            quoted.length <= 5 &&
            (!request[1] || +request[1] === quoted.length) &&
            !hasCamera(prior)
          )
            plan = {
              type: "products",
              groups: [{ kind: "code", codes: quoted }],
              photos: true,
              bulk: bulk(prior),
            };
        }
      }
      plan ??= chooseText(q, prior, rows, policy.products);
    }
  }
  let semantic = false;
  if (!plan && io.semantic && plain && batch.length === 1 && !batch[0].unverifiedAttachment &&
      !memory && !reply && !followUp && !contents && !directCatalog && !explicitModel && !recall &&
      policy.catalog !== "advisor" && policy.training?.behavior?.clarification !== "review" &&
      productNeed(raw)) {
    rows = await io.semantic(raw, await io.identities(), policy.products);
    if (rows.length) {
      semantic = true;
      plan = { type: "products", brief: {query: rows.length === 1 ? rows[0].code : undefined},
        groups: [{kind:"code", codes:rows.map(r => r.code)}] };
    }
  }
  if (!plan) return;
  if (!selected(policy,"stock") && plan.groups.some(g => g.unavailable?.soldOut)) {
    const catalog = await io.identities();
    const used = new Set(plan.groups.flatMap(g => g.codes));
    for (const group of plan.groups) {
      const original = group.unavailable;
      if (!original?.soldOut) continue;
      const source = catalog.find(r => r.id === original.id && r.code === original.code && r.name === original.name);
      if (!source || source.stockUnits > 0) return;
      const noun = plan.modelQuery?.noun;
      const candidates = stockAlternatives(source, catalog).filter(r =>
        !used.has(r.code) && !reviewedArtwork(r)?.conflict && (!noun || modelFamily(r, noun)));
      if (!candidates.length) continue;
      const options = await io.currentOptions(candidates);
      const limit = plan.groups.length === 1 ? Math.min(maxStockAlternatives, policy.products) : 1;
      const picks = candidates.filter(r => options.some(c => c.id === r.id && c.code === r.code &&
        c.name === r.name && safeTitle(c) && !isAdultAssistantProduct(c) && primaryPhoto(c)))
        .slice(0, Math.min(limit, Math.max(0, 5 - used.size)));
      group.codes = picks.map(pick => pick.code);
      for (const pick of picks) used.add(pick.code);
      rows = [...rows, ...picks];
    }
  }
  if(plan.type==="products" && !plan.recall && plan.groups.length===1 && !plan.groups[0].unavailable && !plan.visual &&
     !plan.photos && !contents && !plan.comparedWith && !plan.screenSizes && !plan.requestedInches && !plan.brief?.alternative){
    const group=plan.groups[0];
    group.codes=priority(group.codes.map(code=>({code})),raw,policy).map(r=>r.code);
  }
  const codes = [...new Set(plan.groups.flatMap((g) => g.codes))];
  if (codes.length > 12) return;
  const items = codes.map((code) => rows.find((r) => r.code === code)).filter((r): r is Row => !!r);
  const cards = items.length ? await io.currentOptions(items) : [];
  if (cards.length !== codes.length) return;
  if (contents && cards.length === 1 && !plan.groups.some(g => g.unavailable)) {
    if (cards[0].id !== items[0].id || cards[0].name !== items[0].name) return;
    plan.contents = contentsEvidence(cards[0], contents);
    if(/\b(?:precios?|precio[sx]|cuanto|cuesta|vale|costo|costos|cotiz\w*)\b/.test(words(raw)))plan.contents.priceRequested=true;
  }
  const evidence: Evidence = {
    writer: "Datos verificados de la tienda",
    history: policy.history,
    reason: semantic ? "Búsqueda semántica · Fichas verificadas" : recall ? "Continuación de una cotización reciente" : plan.contents ? "Contenido del producto"
      : plan.brief?.photoOption ? "Opción disponible para confirmar con el cliente"
      : plan.groups.some(g => g.unavailable && g.codes.length) ? "Producto agotado · Alternativa con stock verificado"
      : plan.groups.some(g => g.kind === "reel" && (g.codes.length || g.unavailable))
      ? "Producto del video verificado con el catálogo"
      : "Consulta verificada · " + plan.type,
    ...(plan.type === "alternatives" && alternatives ? { shopping: alternatives.shopping } : {}),
    ...(plan.brief?.query ? {
      shopping: { query: plan.brief.query, shown: codes, max: plan.brief.max },
    } : {}),
    resolution: plan,
    ...(plan.writtenOnly ? { photoIntent: "avoid" as const } : {}),
    ...(plan.contents ? { photoIntent: "avoid" as const, shopping: codes.length ? {
      query: plan.contents === "choose" ? contents!.subject : codes[0], shown: codes, specific: codes.length === 1,
    } : undefined } : {}),
    ...(plan.visual ? { medium: "image" as const } : {}),
    ...(plan.photos ? { photoIntent: "request" as const } : {}),
    products: cards.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      price: c.unitPrice,
      stock: c.stockUnits,
      photo: !plan?.contents && !plan?.writtenOnly && policy.matchPhoto && photoIntent(raw) !== "avoid" ? primaryPhoto(c) : null,
    })),
  };
  if (plan.photos && evidence.products.some((r) => !r.photo)) return;
  const text = resolutionText(evidence, cards, policy);
  return text ? { status: 200 as const, text, evidence } : undefined;
}
