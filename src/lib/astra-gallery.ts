import { currentOptions, identities } from "./astra-catalog-retrieval";
import { matchesProductQuery, normalizeProductQuery, productQueryTerms, resolveCatalogQuery, type CatalogIdentity } from "./catalog-query";
import { isAdultAssistantProduct, isAdultIntent } from "./shop-assistant";
import type { ShopAssistantReply, ShopAssistantProductCard } from "./shop-assistant-types";

// Keep the original type, brand, model, generation and color. Never expand a
// request for one product into a brand search just because its model is absent.
function normalizeModel(value: string) {
  return normalizeProductQuery(value)
    .replace(/\b(?:bombo(?:xs?)?|booms? ?boxs?)(?=\d|\b)/g, "boombox")
    .replace(/\b(boombox|flip|charge|partybox|clip|go)(\d+)\b/g, "$1 $2");
}

export function galleryQuery(message: string) {
  const text = normalizeModel(message);
  if (/\b(no|sin|solo texto|excepto|menos|hasta|presupuesto|soles|asesor|asesora|pago|pague|pedidos?|cotiza\w*|devolucion|entregas?|envios?|delivery|direccion|horario|garantia|soporta|mide|incluye|compatible|funciona|sirve|diferencias?|alternativas?|similares?|barat\w*|mayor|mayorista|unidades|docenas?|caja cerrada|catalogos?)\b/.test(text)) return;
  if (/https?:|\[correo\]|\[enlace\]|\[número\]/i.test(message)) return;
  const query = text.replace(/\b(fotos?|fotografias?|imagen|imagenes|variantes?|colores|mandarme|muestrame|enviame|envia|manda|muestra|pasar|pasarme|quisiera|info|tendras|manejan|marca|del modelo)\b/g, " ");
  const terms = productQueryTerms(query);
  if (terms.every(t => /^(color|roj[oa]|azul|verde|negr[oa]|blanc[oa]|amarill[oa]|gris|rosad[oa]|rosa|purpura|dorado|morado|claro|oscuro|primero|segundo|tercero|grande|pequeno|mediano|si|ese|esa|aquel|aquella|izquierda|derecha|centro)$/.test(t))) return;
  if (!terms.length || terms.length > 14 || !terms.some(t => /[a-z]/.test(t))) return;
  return terms.join(" ");
}

export function galleryRows(query: string, rows: CatalogIdentity[]) {
  const resolved = resolveCatalogQuery(query, rows);
  const adult = isAdultIntent(query);
  const accessory = /\b(fundas?|estuches?|repuestos?|adaptador(?:es)?|protector(?:es)?|soportes?|tripodes?|baterias?|battery|cargador(?:es)?|correas?|cables?|accesorios?)\b/;
  const wantAccessory = accessory.test(resolved);
  const generation = /\bboombox (\d+)\b/.exec(resolved)?.[1];
  const speaker = /\bboombox\b/.test(resolved);
  const exactCode = rows.find(row => normalizeProductQuery(row.code) === resolved);
  const seen = new Set<string>();
  return rows.filter(row => {
    if (!row.isVisible || row.stockUnits <= 0 || !(Number(row.unitPrice) > 0) || !row.code || seen.has(row.code) ||
        /https?:|www\.|[\r\n]/i.test(row.name + row.code) ||
        (!adult && (isAdultAssistantProduct(row) || /bienestar intimo/i.test(normalizeProductQuery(row.category ?? ""))))) return false;
    if (exactCode) return row.id === exactCode.id;
    const name = normalizeModel(row.name);
    if (generation && !wantAccessory && /\bboombox (\d+)\b/.exec(name)?.[1] !== generation) return false;
    if (speaker && !wantAccessory && (/\b(para|tipo|replica|imitacion|compatible)\b/.test(name) ||
      !/\bboombox\b/.test(name) || (/\bjbl\b/.test(resolved) && row.brand && normalizeProductQuery(row.brand) !== "jbl"))) return false;
    if (!wantAccessory && accessory.test(name.split(" con ")[0]) && /\bpara\b/.test(name)) return false;
    // A spec saying "compatible with Model X" must not turn a spare part into Model X.
    if (!matchesProductQuery({ ...row, name, description: null, technicalSpecs: null }, resolved)) return false;
    seen.add(row.code);
    return true;
  });
}

export async function productGallery(message: string, load = identities,
  refresh: (rows: CatalogIdentity[]) => Promise<ShopAssistantProductCard[]> = currentOptions): Promise<ShopAssistantReply | undefined> {
  const query = galleryQuery(message);
  if (!query) return;
  const rows = galleryRows(query, await load());
  if (!rows.length) {
    const generation = /\bboombox (\d{1,2})\b/.exec(query)?.[1];
    if (generation && /\bjbl\b/.test(query) && /^(?:parlantes? )?jbl (?:parlantes? )?boombox \d{1,2}$/.test(query)) {
      return { text: "Por ahora no tengo el JBL Boombox " + generation + " disponible. ¿Te gustaría ver otras versiones?",
        catalogGallery: true, meta: { intent: "product-unavailable" } };
    }
    return;
  }
  const products = await refresh(rows);
  if (!products.length) return;
  const only = products.length === 1 ? products[0] : null;
  return {
    text: only?.name || "Hay " + products.length + " opciones disponibles.", products, catalogGallery: true,
    contextProductCode: only?.code ?? null, catalogMatchCount: products.length,
    meta: { intent: only ? "product-detail" : "exact-model" },
  };
}
