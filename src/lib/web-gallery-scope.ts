import { catalogFilter, conversationalReply, galleryAttribute, matchesFilter, parseGalleryScope } from "./astra-catalog-search";
import { catalogFamilyKey, exactCatalogFamily, matchesCatalogProductFamily } from "./catalog-product-family";

type Item = {name:string; brand?:string|null; category?:string|null; stock?:number; fanTypes?:string[]};
export const galleryWords = (value:string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g,"")
  .toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const identity = (name:string) => galleryWords(name).split(/\b(?:para(?! (?:ninos?|ninas?|fiestas?)\b)|compatibles?|tipo(?! [ac]\b)|estilo|imitacion|replica)\b/)[0].trim();

function hasBrand(p:Item, term:string) {
  const brand=galleryWords(p.brand ?? "");
  if (brand && brand !== "generico") return (" "+brand+" ").includes(" "+term+" ");
  return (" "+identity(p.name)+" ").includes(" "+term+" ");
}

export function matchesGalleryScope(p:Item, scope:NonNullable<ReturnType<typeof parseGalleryScope>>) {
  if (p.stock !== undefined && p.stock <= 0) return false;
  if (scope.kind === "marca") return hasBrand(p,scope.topic);
  if (scope.brand && !hasBrand(p,scope.brand)) return false;
  if (scope.attribute) {
    const main = identity(p.name).split(/\b(?:con|incluye|incluyen)\b/)[0];
    if (!main.split(" ").some(word => galleryAttribute(word) === scope.attribute)) return false;
  }
  if (scope.kind === "categoria") return galleryWords(p.category ?? "") === scope.topic;
  const wanted=catalogFamilyKey(scope.topic);
  const actual=catalogFamilyKey(identity(p.name),"name");
  if (wanted && actual && wanted !== actual && exactCatalogFamily(scope.topic)) return false;
  if (catalogFilter(scope.topic) && (wanted || matchesFilter(p,scope.topic))) return matchesFilter(p,scope.topic);
  if (wanted) return matchesCatalogProductFamily(p,scope.topic);
  return (" "+identity(p.name)+" ").includes(" "+scope.topic+" ");
}

// Resolve only complete subjects. A qualifier is never silently discarded.
export function resolveGalleryScope(subject:string, products:Item[], brands:ReadonlySet<string>) {
  const words=galleryWords(subject);
  if (!words || words.length>130 || conversationalReply(words)) return;
  const shelves=new Set(products.map(p=>galleryWords(p.category ?? "")).filter(Boolean));
  function topic(value:string) {
    const filter=catalogFilter(value);
    if (filter && filter !== "parlante jbl" && (catalogFamilyKey(filter) || !shelves.has(value))) return "tipo|"+filter;
    if (shelves.has(value)) return "categoria|"+value;
    if (exactCatalogFamily(value)) return "tipo|"+value;
    return filter && filter !== "parlante jbl" ? "tipo|"+filter : undefined;
  }
  const standalone=topic(words);
  if (standalone) return standalone+"|";
  const knownBrand=(term:string) => brands.has(term) || products.some(p=>galleryWords(p.brand ?? "")===term);
  const brandOnly=words.replace(/^(?:de (?:la )?)?marca /,"");
  if (knownBrand(brandOnly) || (words!==brandOnly && products.some(p=>hasBrand(p,brandOnly)))) return "marca|"+brandOnly+"|";
  const parts=words.split(" ");
  for (let size=parts.length-1;size>0;size--) {
    for (const prefix of [true,false]) {
      const group=topic((prefix?parts.slice(0,size):parts.slice(-size)).join(" "));
      if (!group) continue;
      const tail=(prefix?parts.slice(size):parts.slice(0,-size)).join(" ");
      const term=tail.replace(/^(?:de (?:la )?marca |marca |de )/,"");
      if (!term || term.split(" ").length>5 || /^\d+$/.test(term) || /\b(?:sin|excepto|menos|hasta|por|quiero|precio|cuanto|para|con|o|y)\b/.test(term)) continue;
      if (knownBrand(term) || /\bmarca\b/.test(tail)) return group+"|"+term;
      if (group.startsWith("tipo|") && galleryAttribute(term)) return "atributo|"+group.slice(5)+"|"+term;
      if (products.some(p=>hasBrand(p,term)) ||
          /^[a-z]{2,30}$/.test(term)) return group+"|"+term;
    }
  }
  // Some ERP records have only a commercial title. Accept a literal short
  // label when the catalogue itself contains it, even before brand backfill.
  if (/^[a-z]{2,}(?: [a-z0-9]+){0,2}$/.test(words) &&
      !/\b(?:quiero|puedo|comprar|pedido|modelo|unidades|gracias|informacion|pagar|envio|entrega)\b/.test(words) &&
      products.some(p=>hasBrand(p,words))) return "marca|"+words+"|";
}
