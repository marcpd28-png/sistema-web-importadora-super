import { customerSpelling } from "./astra-spelling";
import { catalogFamilyKey, matchesCatalogProductFamily } from "./catalog-product-family";
import { matchesProductQuery, normalizeProductQuery, productQueryTerms, productTermAlternatives, resolveCatalogQuery, type CatalogIdentity } from "./catalog-query";
import { isAdultAssistantProduct, isAdultIntent } from "./shop-assistant";
import { words } from "./astra-policy";
import { isBlockedPublicProductCode } from "./public-product-blocklist";

const accessory = /\b(fundas?|estuches?|repuestos?|adaptador(?:es)?|protector(?:es)?|soportes?|holders?|tripodes?|bases?|baterias?|battery|cargador(?:es)?|correas?|almohadillas?|cables?|accesorios?|filtros?|carcasas?|mandos?|controles?|estabilizadores?|mousepads?|alfombrillas?|convertidores?|pedestales?|antenas?|cuchillas?|helices?)\b/;
export const colors = /\b(roj[oa]|azul|verde|negr[oa]|blanc[oa]|amarill[oa]|gris|rosad[oa]|rosa|purpura|dorad[oa]|morado|celeste|naranja|plateado|camuflado|lila|black|white|red|blue|pink|green|gold)\b/;
const colorWords: Record<string, string> = {
  azules: "azul", verdes: "verde", negros: "negro", negras: "negro", blancos: "blanco", blancas: "blanco",
  rojos: "rojo", rojas: "rojo", amarillos: "amarillo", grises: "gris", rosados: "rosado", rosadas: "rosado",
  morados: "morado", celestes: "celeste", dorados: "dorado", plateados: "plateado",
  black: "negro", white: "blanco", red: "rojo", blue: "azul", pink: "rosado", green: "verde",
  gold: "dorado", purple: "purpura", orange: "naranja", yellow: "amarillo", gray: "gris", grey: "gris",
  roja: "rojo", negra: "negro", blanca: "blanco", rosada: "rosado", amarilla: "amarillo", morada: "morado",
};
const aliases: Record<string, string> = {
  industriales:"industrial", portatiles:"portatil", inalambricos:"inalambrico", inalambricas:"inalambrico",
  inalambrica:"inalambrico", smartwatches:"smartwatch", hervidora:"hervidor", hervidoras:"hervidores",
  soportes:"soporte", protectores:"protector", estabilizadores:"estabilizador", proyectores:"proyector",
  microfonos:"microfono", computadoras:"computadora", accesorios:"accesorio", celulares:"celular",
  manos:"mano", escritorio:"mesa", desktop:"mesa", automovil:"auto", coche:"auto", vehiculos:"auto",
  hogar:"casa", domestico:"casa", domesticos:"casa", bt:"bluetooth", auricular:"audifono", auriculares:"audifonos",
  ...colorWords,
};
const alias = (token: string) => Object.hasOwn(aliases, token) ? aliases[token] : token;
export function normalizeModel(value: string) {
  const normalized = normalizeProductQuery(value);
  // The supplier calls interchangeable massage heads "cabezas". Keep
  // the requested count and leave other kinds of heads untouched.
  const query = /\bmasajeador(?:es)?\b/.test(normalized)
    ? normalized.replace(/\b(\d+) cabezales\b/g, "$1 cabezas") : normalized;
  return query
    .replace(/\b(?:bombo(?:xs?)?|booms? ?boxs?)(?=\d|\b)/g, "boombox")
    .replace(/\b(boombox|flip|charge|partybox|clip|go)(\d+)\b/g, "$1 $2")
    .replace(/\bsmart watch\b/g, "smartwatch")
    .split(" ").map(alias).join(" ");
}

// Short suffixes may disappear from the search terms. Require the full
// variant on the record, including the supplier's code in the title.
export function matchesCode(code: string, row: { code: string; name: string }) {
  const sku = words(row.code);
  const asked = words(code);
  if (asked === sku) return true;
  const printed = /^\s*\(([^()]+)\)/.exec(row.name)?.[1];
  return asked.startsWith(sku + " ") && !!printed && asked === words(printed);
}

export function matchesVariant(message: string, row: { code: string; name: string }) {
  if (literalCode(message) === row.code.toLowerCase()) return true;
  const variants = message.match(/\b[a-z]{1,6}\d{2,6}(?:[-_][a-z0-9]+)+(?:\/[a-z0-9]+)*\b/gi);
  if (!variants) return true;
  return variants.every(v => matchesCode(v, row));
}

// Parse the full question before normalizing: punctuation, short suffixes
// and even words such as SU can be part of the store's actual SKU.
function literalCode(message: string) {
  const input = message.trim().toLowerCase().replace(/^[¿¡]/, "").replace(/[!?]+$/, "")
    .replace(/^(?:(?:hola|buenos días|buenos dias|buenas tardes|buenas noches)[, ]+)+/, "")
    .replace(/ (?:por favor|porfa|gracias)$/, "");
  const code = input.replace(/^(?:y )?(?:(?:precio|stock|cuánto cuesta|cuanto cuesta|código|codigo|sku|modelo|tienes|tienen|hay|del|de|el|la) )+/, "");
  if (!/\d/.test(code) || /\d{8}/.test(code) || !/^[a-z0-9(][a-z0-9() _./-]{1,63}$/.test(code)) return;
  if (!/[a-z]/.test(code) && !/\b(?:precio|stock|codigo|código|sku|modelo)\b/.test(input)) return;
  return code;
}

export function catalogCode(message: string, inventory: CatalogIdentity[]) {
  const key = literalCode(message);
  if (!key) return;
  const matching = inventory.filter(row => row.code.toLowerCase() === key);
  if (matching.length === 1 && eligible(matching[0], false) && !isBlockedPublicProductCode(matching[0].code)) return key;
}

const modifiers = /^(color|claro|oscuro|primero|segundo|tercero|grande|pequeno|mediano|si|ese|esa|aquel|aquella|izquierda|derecha|centro)$/;
export function galleryQuery(message: string) {
  const text = normalizeModel(customerSpelling(message));
  if (/\b(no|sin|solo texto|excepto|menos|hasta|presupuesto|soles|asesor|asesora|pago|pague|pedidos?|cotiza\w*|devolucion|entregas?|envios?|delivery|direccion|horario|garantia|soporta|mide|incluye|compatible|funciona|sirve|diferencias?|alternativas?|similares?|barat\w*|mayor|mayorista|unidades|docenas?|caja cerrada)\b/.test(text)) return;
  if (/https?:|\[correo\]|\[enlace\]|\[número\]/i.test(message)) return;
  const query = text.replace(/\b(fotos?|fotografias?|imagen|imagenes|variantes?|colores?|mandarme|muestrame|enviame|envia|manda|muestra|pasar|pasarme|quisiera|info|tendras|manejan|marca|categorias?|del modelo|cuales|vendes|me muestras|puedes mandarme)\b/g, " ");
  const terms = productQueryTerms(query);
  if (terms.every(t => modifiers.test(t) || colors.test(t))) return;
  if (!terms.length || terms.length > 14 || !terms.some(t => /[a-z]/.test(t))) return;
  return terms.join(" ");
}

const techTarget = /\b(laptops?|notebooks?|computadora|cpu|pc|celular|telefonos?|smartphones?|tablet|consolas?)\b/;
const cooling = /\b(coolers?|refrigerantes?|disipador(?:es)?)\b/;
const airflow = /\b(ventilador(?:es)?|fans?)\b/;
const target = /\b(para|compatible|compatibles|repuesto de|tipo|estilo|forma de)\b/;
const joined = /\b(con|incluye|incorpora|integrado|with)\b/;
const identityWords = (value: string) => productQueryTerms(normalizeModel(value).replace(/\bfotos?\b/g, " ")).join(" ");
const label = (row: CatalogIdentity) => (row.category || "").split(" (")[0].trim();
const primaryName = (row: CatalogIdentity) => normalizeModel(row.name.replace(/^\s*\([^)]{1,64}\)\s*/, ""));
const eligible = (row: CatalogIdentity, adult: boolean) => row.isVisible && row.stockUnits > 0 && Number(row.unitPrice) > 0 &&
  row.code && !/https?:|www\.|[\r\n]/i.test(row.name + row.code) &&
  (adult || (!isAdultAssistantProduct(row) && !/bienestar intimo/i.test(normalizeProductQuery(row.category ?? ""))));

function alternatives(term: string) {
  const forms = productTermAlternatives(term).map(alias);
  if (term.endsWith("es") && /(?:or|ar|al|il|on|ol|el|er|ir)es$/.test(term)) forms.push(term.slice(0,-2));
  if (term === "soporte") forms.push("holder");
  if (term === "computadora") forms.push("pc");
  if (term === "inalambrico") forms.push("bluetooth", "wireless");
  return forms;
}

function select(query: string, rows: CatalogIdentity[]) {
  const adult = isAdultIntent(query) || query === "bienestar intimo";
  const family = catalogFamilyKey(query);
  const terms = query.split(" ");
  const constraints = terms.map(alternatives);
  if (query === "consola juegos") constraints[1].push("videojuego", "videojuegos");
  const exactCode = rows.find(row => row.code.toLowerCase() === query) ??
    rows.find(row => normalizeProductQuery(row.code) === query);
  const projectionFabric = /^telas? (?:proyector(?:es)?|projectors?)$/.test(query);
  const wantAccessory = accessory.test(query.split(joined)[0]);
  const generation = /\bboombox (\d+)\b/.exec(query)?.[1];
  const speaker = /\bboombox\b/.test(query);
  const fans = airflow.test(query);
  const tech = cooling.test(query) || (fans && techTarget.test(query));
  const labels = new Map<string, [string, string]>();
  const seen = new Set<string>();
  return rows.filter(row => {
    if (!eligible(row, adult) || seen.has(row.code)) return false;
    if (exactCode) return row.id === exactCode.id;
    const name = primaryName(row);
    // Here the item for sale is the fabric. The projector is its intended use.
    if (projectionFabric) return /\btela (?:para |de )?(?:projector|proyector)\b/.test(name);
    const shelf = label(row);
    const category = row.category || "";
    if (!labels.has(category)) labels.set(category, [identityWords(shelf), identityWords(category)]);
    const [shelfKey, fullKey] = labels.get(category)!;
    const wholeShelf = shelfKey === query || fullKey === query;
    if (fans && !tech && !wantAccessory && (techTarget.test(name) || cooling.test(name))) return false;
    if (!wantAccessory && /\b(?:speaker tripod|tripod stand|tripod for)\b/.test(name)) return false;
    // A complete department name can include several distinct product types.
    // A lone noun never inherits every item from a mixed department.
    if (wholeShelf && (!family || (query === fullKey && fullKey !== shelfKey) ||
        (/\by\b/i.test(shelf) && terms.length > 1) ||
        (family === "battery" && /\bpowerbank\b/.test(name)))) {
      seen.add(row.code);
      return true;
    }
    const head = name.split(target)[0].split(joined)[0];
    const headFamily = catalogFamilyKey(head, "name");
    // Accessories explicitly named by the buyer remain searchable. A model
    // printed after "para" is a compatibility target, not an identity.
    if (!wantAccessory && !tech && accessory.test(head) && (!headFamily ||
        ["accessory","charger","battery","cable"].includes(headFamily)) &&
        !(wholeShelf && terms.length > 1 && !family)) return false;
    if (/^(?:computadora|pc)(?: |$)/.test(query) && !wantAccessory &&
        !/\b(computadora|mini pc|desktop pc|ordenador)\b/.test(name) && shelfKey !== "mini pc") return false;
    if (family === "microphone" && /\bmic\b/.test(name) && /\b(teclado|mouse|camara web)\b/.test(name) &&
        !/\b(microfono|microphone)\b/.test(name)) return false;
    if (speaker && !wantAccessory && (/\b(para|tipo|replica|imitacion|compatible)\b/.test(name) ||
      !/\bboombox\b/.test(name) || (/\bjbl\b/.test(query) && row.brand && normalizeProductQuery(row.brand) !== "jbl") ||
      (generation && /\bboombox (\d+)\b/.exec(name)?.[1] !== generation))) return false;
    const product = { ...row, name, code: normalizeModel(row.code), description: null, technicalSpecs: null };
    const termsIn = (value: string, skip?: RegExp) => {
      const tokens = new Set(value.split(" "));
      return constraints.every((forms, i) => skip?.test(terms[i]) || forms.some(word => tokens.has(word)));
    };
    const identity = [name, product.code, normalizeModel(row.brand || ""), normalizeModel(row.externalCode || "")].join(" ");
    if (/^(?:computadora|pc)$/.test(query) && shelfKey === "mini pc") {
      seen.add(row.code);
      return true;
    }
    if (tech && !/\b(funda|repuesto|cable|bateria|protector)\b/.test(query)) {
      if (!(cooling.test(name) || (airflow.test(name) && techTarget.test(name))) ||
          !termsIn(identity + " " + normalizeModel(shelf), /\b(ventilador(?:es)?|fans?|coolers?)\b/)) return false;
    } else if (fans && !wantAccessory) {
      if (techTarget.test(name) || cooling.test(name) || !airflow.test(name) ||
          /\b(?:tipo|forma de|estilo) (?:un )?(?:ventilador|fan)\b|\b(calefactor|heater)\b/.test(name) ||
          !matchesCatalogProductFamily(product, "ventilador")) return false;
      // Use only explicit form factors when a buyer answers a use question.
      const uses = [
        /\b(mesa|casa|pared|techo|torre|pedestal|pie|pulgadas|enfriador)\b/.test(name) && "casa",
        /\b(mesa|torre|pedestal|pie|pared|pulgadas)\b/.test(name) && "oficina",
        /\b(mano|mini|portatil|cuello|sombrero|personal)\b/.test(name) && "uso personal",
      ].filter(Boolean).join(" ");
      if (!wholeShelf && !termsIn(identity + " " + uses, airflow)) return false;
    } else {
      const byFamily = matchesCatalogProductFamily(product, query);
      const fullCategory = wholeShelf && (terms.length > 1 || !family || byFamily || !headFamily);
      const typed = byFamily && (matchesProductQuery({ ...product, category: null }, query) || termsIn(identity));
      const inShelf = byFamily && family && !/\by\b/i.test(shelf) &&
        shelfKey.split(" ").some(w => alternatives(terms[0]).includes(w)) &&
        termsIn(identity + " " + shelfKey) && !/\b(accesorio|repuesto|soporte)\b/.test(shelfKey);
      if (!fullCategory && !typed && !inShelf) return false;
      if (!wantAccessory && !fullCategory && !family && !termsIn(head + " " + product.code + " " + normalizeModel(row.brand || "")) &&
          !termsIn(name.split(target)[0])) return false;
    }
    seen.add(row.code);
    return true;
  });
}

export function gallerySelection(query: string, rows: CatalogIdentity[]) {
  const results = select(query, rows);
  if (results.length) return { query, rows: results };
  // Only correct a spelling error after literal matching. Digits stay intact.
  if (query.split(" ").some(t => colors.test(t) || /\d/.test(t))) return { query, rows: results };
  const corrected = resolveCatalogQuery(query, rows);
  return { query: corrected, rows: corrected === query ? [] : select(corrected, rows) };
}

export function galleryRows(query: string, rows: CatalogIdentity[]) {
  return gallerySelection(query, rows).rows;
}
