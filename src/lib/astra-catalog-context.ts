import { catalogPhotoUrls } from "./telegram-product-image";
import { prisma } from "./prisma";
import { words, type Policy } from "./astra-policy";
import { ASSISTANT_PRODUCT_SELECT, mapAssistantProduct } from "./shop-assistant";
import type { ShopAssistantProductCard, ShopAssistantReply } from "./shop-assistant-types";

type Answer = { facts: ShopAssistantReply; reason: string; fixed: true };
type Product = { name: string; code: string; sellable: boolean; card: ShopAssistantProductCard };
const family = "Robots de compañía";
const models: [string, RegExp][] = [
  ["Eilik", /\b(?:eilik|eillik|eilik[es]|eilick|elik|e ilik|eylik|ailik|e ilick|eilik robot)\b/],
  ["EMO1", /\bemo ?1\b/], ["EMO2", /\bemo ?2\b/], ["EMO", /\bemo\b(?! [12]\b)/],
  ["Loona", /\bloona\b/], ["Looi", /\blooi\b/], ["Ebo Se", /\bebo(?: se)?\b/], ["Aibi", /\baibi\b/],
];
const companion = /\b(?:robots?|robotitos?|roboticos?)\b/;
const companionTerms = /\b(?:mascotas?|de compania|companeros?|companion|de escritorio|de mesa|interactivos?|emocionales?|virtuales?|amiguitos?|amigos?)\b/;
const exclude = /\b(?:aspiradoras?|limpieza|vacuum|dispensador|alimento|alimentador|comedero|cargador|seguridad|robotizada|repuesto|accesorios?|no quiero|no busco|no es|devolucion|pague|voucher|comprobante|pedido|envios?|asesor|reclamo)\b/;
const familyTerms = /\b(?:mascotas? (?:roboticas?|virtuales?|electronicas?|digitales?)|pet robots?|robot pets?|robomascotas?)\b/;

export function companionRequest(message: string) {
  const normalized = words(message);
  if (exclude.test(normalized)) return null;
  const names = models.filter(([, pattern]) => pattern.test(normalized)).map(([name]) => name);
  const robot = companion.test(normalized) && companionTerms.test(normalized);
  if (!names.length && !robot && !familyTerms.test(normalized)) return null;
  return { names, alternatives: /\b(tipo|como|parecid[oa]s?|similares?|alternativas?|estilo)\b/.test(normalized) };
}

function modelLabel(row: Product) {
  return row.name.replace(/^\([^)]*\)\s*/, "").replace(/^(?:SQ )?(?:MINI )?ROBOT INTELIGENTE\s*/i, "").trim();
}

async function robotProducts(): Promise<Product[]> {
  const [products, settings] = await Promise.all([
    prisma.product.findMany({ where: { category: family }, select: { ...ASSISTANT_PRODUCT_SELECT,
      media: { ...ASSISTANT_PRODUCT_SELECT.media, take: undefined, where: { type: "IMAGE" } } },
      orderBy: [{ unitPrice: "asc" }, { code: "asc" }] }),
    prisma.storeSettings.findUnique({ where: { id: 1 }, select: { currencySymbol: true } }),
  ]);
  return products.map(item => ({ code: item.code, name: item.name,
    sellable: item.isVisible && Number(item.unitPrice) > 0 && item.stockUnits > 0,
    card: { ...mapAssistantProduct(item, settings?.currencySymbol || "S/"), catalogPhotos: catalogPhotoUrls(item.code, item) } }));
}

export async function companionAnswer(message: string, p: Policy, load = robotProducts): Promise<Answer | null> {
  const request = companionRequest(message);
  if (!request || !p.interpretNames || /\b[a-z]{1,4}\d{2,}\b/i.test(message)) return null;
  const rows = await load();
  if (!rows.length) return null;
  const { names, alternatives } = request;
  const available = rows.filter(row => row.sellable);
  const matching = (row: Product, name: string) => name === "EMO"
    ? /\bemo ?[12]?\b/.test(words(row.name)) : (" " + words(row.name) + " ").includes(" " + words(name) + " ");
  const requested = available.filter(row => names.some(name => matching(row, name)));
  const missing = names.filter(name => !requested.some(row => matching(row, name)));
  const offerOthers = alternatives || !requested.length;
  const choices = [...requested, ...(offerOthers ? available.filter(row => !requested.includes(row)) : [])].slice(0, p.allProductPhotos && p.matchPhoto && !missing.length ? undefined : p.products);
  const single = names.length > 0 && !missing.length && choices.length === 1 && !alternatives && requested.length === 1;
  const title = missing.length ? "No tengo stock confirmado de " + missing.join(" ni ") + "." :
    names.length ? "" : "Estos son nuestros robots de compañía.";
  const list = choices.map(row => modelLabel(row) + " a " + row.card.unitPrice);
  const follow = p.tone === "formal" ? "¿Le interesa alguno?" : "¿Te interesa alguno?";
  const intro = missing.length || alternatives ? "Como opciones disponibles tengo " : "";
  let text = [title, list.length ? intro + list.join(", ") + "." : "", list.length ? follow : "Puedo consultar la disponibilidad en tienda."].filter(Boolean).join(" ");
  if (single) {
    const item = choices[0];
    text = modelLabel(item) + " (" + item.code + ") cuesta " + item.card.unitPrice + " por unidad. " +
      (item.card.stockUnits === 1 ? "Queda 1 unidad." : "Hay " + item.card.stockUnits + " unidades en stock.");
  }
  if (!available.length && !missing.length) text = "Por ahora no tengo stock confirmado de robots de compañía. Puedo consultarlo en tienda.";
  if (text.length > 280) text = (missing.length ? title + " " : "") + "Puedo ayudarte a revisar los modelos de robots de compañía.";
  return { facts: { text,
    ...(!missing.length && choices.length ? { shopping: single
      ? { query: words(choices[0].code), specific: true } : { query: "robots compania" } } : {}),
    catalogGallery: p.allProductPhotos && p.matchPhoto && !missing.length, products: choices.map(r => r.card), contextProductCode: single ? choices[0].code : null,
    meta: { intent: single ? "product-detail" : missing.length ? "semantic-alternatives" : "companion-options" } }, fixed: true,
    reason: "Robots de compañía" + (missing.length ? " · Sin stock confirmado de " + missing.join(", ") : names.length ? " · " + names.join(", ") : " · Nombre popular") };
}
