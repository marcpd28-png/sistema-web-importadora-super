import { getPublicProductName } from "@/lib/product-name";

import { REVIEWED_STOREFRONT_CATEGORIES } from "./storefront-category-review";
import { REVIEWED_PUBLIC_CATEGORIES } from "./storefront-public-review";

// Commercial navigation is independent of ERP category labels and synchronization.
export const STOREFRONT_FAMILIES = [
  ["audio", "Audio"], ["moviles", "Celulares, tablets y wearables"],
  ["carga", "Cargadores y accesorios"], ["relojes", "Relojes inteligentes"],
  ["computacion", "Computación"], ["tv-videojuegos", "TV, proyectores y videojuegos"],
  ["foto-video", "Drones, foto y video"], ["hogar", "Hogar y cocina"],
  ["seguridad", "Hogar inteligente y seguridad"], ["auto", "Autos y motos"],
  ["cuidado", "Cuidado personal"], ["juguetes-escolares", "Juguetes y escolares"],
  ["bolsos", "Bolsos y accesorios"], ["intimo", "Bienestar íntimo"],
  ["moda", "Moda y accesorios"],
  ["deportes", "Deportes y fitness"],
  ["robotica", "Robótica"],
  ["combos-ofertas", "Combos y ofertas"],
] as const;

export const STOREFRONT_CATEGORIES = [
  ["audifonos", "Audífonos", "audio"], ["parlantes", "Parlantes", "audio"],
  ["microfonos", "Micrófonos", "audio"], ["audio-profesional", "Audio profesional", "audio"], ["radios", "Radios y comunicación", "audio"],
  ["tablets", "Tablets", "moviles"], ["celulares", "Celulares", "moviles"],
  ["accesorios-tablets", "Accesorios para tablets", "moviles"], ["lentes-inteligentes", "Lentes inteligentes", "moviles"],
  ["cargadores", "Cargadores", "carga"], ["cables", "Cables y adaptadores", "carga"],
  ["power-banks", "Power banks y energía", "carga"], ["soportes-celular", "Soportes para celular", "carga"], ["accesorios-celular", "Accesorios para celular", "carga"],
  ["smartwatches", "Relojes y pulseras inteligentes", "relojes"], ["correas", "Correas y accesorios", "relojes"],
  ["mouse-teclados", "Mouse y teclados", "computacion"], ["monitores", "Monitores y extensores de pantalla", "computacion"],
  ["accesorios-pc", "Accesorios para computadora", "computacion"], ["memorias", "Memorias USB y microSD", "computacion"],
  ["redes", "Redes y conectividad", "computacion"], ["pos-impresion", "Impresión y punto de venta", "computacion"], ["traductores", "Traductores y asistentes inteligentes", "computacion"],
  ["proyectores", "Proyectores", "tv-videojuegos"], ["pantallas-proyeccion", "Pantallas y accesorios de proyección", "tv-videojuegos"],
  ["televisores", "Televisores y accesorios", "tv-videojuegos"], ["tv-digital", "TV digital y decodificadores", "tv-videojuegos"], ["tv-box", "TV Box y streaming", "tv-videojuegos"],
  ["consolas", "Consolas de videojuegos", "tv-videojuegos"], ["mandos", "Mandos y accesorios de videojuegos", "tv-videojuegos"],
  ["drones", "Drones", "foto-video"], ["accesorios-drones", "Accesorios para drones", "foto-video"],
  ["foto-video", "Cámaras y accesorios de foto y video", "foto-video"],
  ["cocina", "Cocina y electrodomésticos", "hogar"], ["iluminacion", "Iluminación", "hogar"], ["energia-solar", "Energía solar", "hogar"],
  ["ventiladores", "Ventiladores y climatización", "hogar"], ["lavanderia", "Lavandería y planchado", "hogar"], ["herramientas", "Herramientas y limpieza", "hogar"], ["hogar", "Organización y accesorios del hogar", "hogar"],
  ["alexas", "Amazon Echo y Alexa", "seguridad"], ["hogar-inteligente", "Enchufes y hogar inteligente", "seguridad"],
  ["camaras-seguridad", "Cámaras y grabadores de seguridad", "seguridad"], ["alarmas-sensores", "Alarmas y sensores", "seguridad"],
  ["autos-motos", "Accesorios para autos y motos", "auto"], ["movilidad-electrica", "Movilidad eléctrica", "auto"],
  ["afeitadoras", "Afeitadoras y cortadoras", "cuidado"], ["cabello", "Secadoras y alisadores", "cuidado"],
  ["cuidado-personal", "Masajeadores y cuidado personal", "cuidado"],
  ["juguetes", "Juguetes", "juguetes-escolares"], ["escolares", "Útiles escolares", "juguetes-escolares"],
  ["bolsos", "Mochilas, carteras y bolsos", "bolsos"], ["bienestar-intimo", "Bienestar íntimo", "intimo"],
  ["ropa", "Ropa y accesorios", "moda"],
  ["fitness", "Fitness y accesorios deportivos", "deportes"],
  ["enchufes-adaptadores", "Tomacorrientes y adaptadores de enchufe", "carga"],
  ["sillas-gamer", "Sillas gamer", "computacion"],
  ["cintas-adhesivas", "Cintas adhesivas y de embalaje", "hogar"],
  ["griferia", "Grifería y calentadores de agua", "hogar"],
  ["encendedores", "Encendedores y mecheros", "hogar"],
  ["control-insectos", "Control de insectos", "hogar"],
  ["robots-compania", "Robots de compañía", "robotica"],
  ["robots-servicio", "Robots de servicio", "robotica"],
  ["mezcladoras-audio", "Mezcladoras e interfaces de audio", "audio"],
  ["accesorios-audio", "Accesorios y repuestos de audio", "audio"],
  ["reproductores-audio", "Reproductores de CD y cassette", "audio"],
  ["protectores-celular", "Fundas y protección para celular", "carga"],
  ["relojes-convencionales", "Relojes de pulsera", "relojes"],
  ["computadoras", "Computadoras y mini PC", "computacion"],
  ["impresoras", "Impresoras", "computacion"],
  ["mascotas", "Productos para mascotas", "hogar"],
  ["cerraduras", "Cerraduras y candados inteligentes", "seguridad"],
  ["localizadores", "Localizadores de objetos", "seguridad"],
  ["sombreros-gorras", "Sombreros y gorras", "moda"],
  ["combos", "Combos de productos", "combos-ofertas"],
  ["lotes-oferta", "Lotes surtidos en oferta", "combos-ofertas"],
  ["otros", "Más productos", "hogar"],
] as const;

export function normalizeCatalogText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

const OVERRIDES: Record<string, string> = {
  N33: "soportes-celular", O07: "cargadores", P1073: "radios", P920: "parlantes",
  N917: "afeitadoras", L500: "cabello", N299: "autos-motos", N439: "hogar",
  N2325: "accesorios-pc", HPM32: "memorias", N2255: "iluminacion", N2098: "herramientas",
  N2176: "herramientas", N495: "redes", N927: "radios", N419: "autos-motos",
  PC367: "mouse-teclados", PC372: "audifonos", O825: "camaras-seguridad",
  O925: "escolares", N238: "televisores", N2078: "pantallas-proyeccion",
  N2261: "redes", O872: "televisores", L462: "hogar", N1436: "herramientas", N2100: "hogar",
  "O1014-NEGRO": "mouse-teclados", N2238: "hogar-inteligente", N2163: "hogar-inteligente",
  N1246: "hogar-inteligente", PC401: "monitores", PC402: "monitores", N2318: "herramientas",
  P1006: "radios", N2282: "radios", N2028: "hogar-inteligente", P373: "parlantes",
  "RGLO-TAPE": "hogar", "RGLO-MATE": "cocina", "RGLO-BOT": "hogar",
  // These titles are abbreviated in the ERP. Their source images were checked
  // against the commercial SKU before assigning the display category.
  "N2016 - SQ": "soportes-celular", O1828: "audifonos", "O462-NEGRO": "parlantes",
  N2139: "energia-solar", O870: "audio-profesional",
  // Visual checks of current ERP product images. Keep the commercial SKU as the
  // key because some older titles omit the product type.
  H118: "soportes-celular", H119: "soportes-celular", N134: "accesorios-celular",
  "(BT465)": "audifonos", "07434": "audifonos", N2237: "audio-profesional",
  // Exact model evidence: manufacturer pages identify these abbreviated titles.
  O18: "audifonos", O1836: "hogar-inteligente", O1833: "hogar-inteligente",
  O1834: "hogar-inteligente", O1837: "hogar-inteligente", O1114: "redes",
  O920: "tablets", O851: "televisores",
  // A ring light is a camera/phone accessory, not a handset. Keep this explicit
  // until the upstream commercial feed exposes a sufficiently precise category.
  N2207: "foto-video",
};

// Curated cross-sells belong in the visual "Productos relacionados" section;
// they must not force a product into the primary browsing category of the item
// they complement. Codes keep this deliberately narrow and reviewable.
const CURATED_RELATED_CODES_BY_CATEGORY: Record<string, readonly string[]> = {
  celulares: ["N2207"],
};

export function getCuratedRelatedProductCodes(categorySlug: string): readonly string[] {
  return CURATED_RELATED_CODES_BY_CATEGORY[categorySlug] ?? [];
}

type Classifiable = { code: string; name: string; category?: string | null };
function reviewedCategory(product: Classifiable) {
  const code = product.code.trim().toUpperCase();
  const decision = REVIEWED_PUBLIC_CATEGORIES.get(code);
  if (decision) {
    const [model, slug] = decision;
    const name = normalizeCatalogText(getPublicProductName(product.name));
    if (typeof model === "string" ? name === normalizeCatalogText(model) : model.test(name)) return slug;
  }
  const reviewed = REVIEWED_STOREFRONT_CATEGORIES[code];
  if (reviewed && normalizeCatalogText(product.name) === normalizeCatalogText(reviewed[0])) return reviewed[1];
}

export function getReviewedCategoryName(product: Classifiable) {
  const slug = reviewedCategory(product);
  return slug && STOREFRONT_CATEGORIES.find(([key]) => key === slug)?.[1];
}

export function getStorefrontCategorySlug(product: Classifiable): string {
  const reviewed = reviewedCategory(product);
  if (reviewed) return reviewed;
  const key = product.code.trim().toUpperCase();
  const override = !REVIEWED_PUBLIC_CATEGORIES.has(key) && OVERRIDES[key];
  if (override) return override;
  const code = product.code.trim();
  const readableCode = code.replace(/^[^a-z0-9]+/i, "");
  const name = normalizeCatalogText(getPublicProductName(product.name));
  const rules: Array<[RegExp, string]> = [
    [/consolador|vibrador|dildo|juguete sex/, "bienestar-intimo"],
    [/casaca|pantalon|leggins|polera|vestido|chaleco|\bbuzo\b|poncho/, "ropa"],
    [/gorra|bufanda/, "ropa"],
    [/parches?.*(?:dolor|muscular|pies)|rizador.*pestana/, "cuidado-personal"],
    [/tobillera|rodillera|rueda abdominal|maquina.*ejercicio|pesas.*ejercicio|cuerda.*saltar|banda.*resistencia|liga.*resistencia/, "fitness"],
    [/bicicleta electrica|bicimoto|moto electrica|scooter electrico/, "movilidad-electrica"],
    [/detector.*humo|alarma.*(?:puerta|ventana|movimiento)|sensor.*(?:puerta|ventana|movimiento)|sistema.*seguridad.*panel|cerradura inteligente/, "alarmas-sensores"],
    [/kit solar|inversor solar|panel solar|controlador.*solar/, "energia-solar"],
    [/impresora termica|etiquetadora|lector.*(?:codigo|barra)|caja registradora|\bpos[- ]/, "pos-impresion"],
    [/mini impresora/, "pos-impresion"],
    [/traductor.*(?:voz|texto)|traductor inteligente/, "traductores"],
    [/mezclador(?:a)?.*(?:sonido|audio)|consola.*(?:sonido|audio)|tarjeta.*sonido|amplificad[oa]r|audio interface|interfaz de audio/, "audio-profesional"],
    [/decodificador|\bisdbt?\b|set top box/, "tv-digital"],
    [/enchufe inteligente|tomacorriente.*wifi|apagador.*inteligente|smart plug|localizador|smart tag|candado inteligente|timbre|dispensador.*mascota.*wifi|basurero.*inteligente/, "hogar-inteligente"],
    [/\becho (dot|spot|show|pop|studio)\b|\bparlante alexa\b|\balexa echo\b/, "alexas"],
    [/(ecran|tela|pantalla|soporte|tripode|control remoto).*pro[ jy]ector|\becran\b/, "pantallas-proyeccion"],
    [/(bateria|helice|repuesto|protector|estuche).*\b(dron|drone|dji)\b/, "accesorios-drones"],
    [/\bdron(es|e)?\b|dji (mini|neo|avata|flip)/, "drones"],
    [/\bproyector\b|\bprojector\b/, "proyectores"],
    [/^(mando|control|gamepad|joystick)\b.*(consola|videojuego|playstation|xbox|nintendo)/, "mandos"],
    [/\bconsola\b|game ?stick|game player|\br36s\b/, "consolas"],
    [/joystick|gamepad|\bmando\b|vr box/, "mandos"],
    [/extensor.*pantalla|extensor screen|\bmonitor\b/, "monitores"],
    [/mouse|teclado|keyboard/, "mouse-teclados"],
    [/^(?:celular |smartphone )?(?:motorola )?moto g\s*\d/, "celulares"],
    [/para auto|para carro|para moto|para casco|car ?play|cigarrera|dashcam|arrancador|parabrisas|autoradio|camara.*retrovisor|\b(?:auto|carro|moto|bicicleta|bicileta)\b/, "autos-motos"],
    [/compresor|inflador/, "autos-motos"],
    [/ventilador|enfriador de aire|climatizador|deshumidificador/, "ventiladores"],
    [/intercomunicador|walkie|radio motorola|megafono/, "radios"],
    [/audifono|auricular|headphone|headset|bluetooth deportivo|\bbuds\b|\bairpods\b/, "audifonos"],
    [/microfono|microphone/, "microfonos"],
    [/afeit|rasur|corta.*(pelo|cabello)|cortadora.*multifuncional|\btrimmer\b|\bkemei\b/, "afeitadoras"],
    [/alisador|alizador|secador.*cab|ondulador|cepillo secador|plancha.*cabello/, "cabello"],
    [/lampara|linterna|reflector|tira.*led|cinta.*led|luces.*led|guirnalda|\bfoco\b|aro.*led|(?:panel|planel).*(?:led|matrix)|led.*(?:matrix|light strip)/, "iluminacion"],
    [/taladro|hidrolavadora|aspiradora|vacuum|manguera|pistola.*(?:pintura|clavos)|soplador|clavadora|motosierra|soldadora|soldarora|cinta (?:adhesiva|de embalaje)/, "herramientas"],
    [/power ?bank|bateria portatil|cargador portatil|extra battery pack|\bpila(s)?\b|estacion.*energia|panel solar/, "power-banks"],
    [/correa.*(watch|reloj)|cargador.*watch/, "correas"],
    [/cargador|cha(?:rger|rer)|power adapter|dado.*(?:adapter|tipo c|usb)|adapter.*(?:tipo c|usb)/, "cargadores"],
    [/memoria|micro ?sd|pendrive|usb (dato|diseno)|\busb\b.*\b\d+\s*gb\b/, "memorias"],
    [/repetidor|router|mesh|starlink|range extender|adaptador.*(bluetooth|red)|generador bluetooth/, "redes"],
    [/soporte.*laptop|holder.*laptop|cooler.*(?:laptop|stand)|puntero laser|combo gamer|\b(?:usb )?hub\b/, "accesorios-pc"],
    [/tripod(?:e)?|gimbal|aro de luz|camara.*deportiva|camara (?:de )?accion|e?stabilizador de video|web ?cam/, "foto-video"],
    [/soporte.*(?:celular|telefono)|holder.*celular|\bholder\b|soporte.*cuello|cooler.*celular|(?:palo.*selfie|selfie stick)|lanyard|colgador.*cuello/, "soportes-celular"],
    [/\bcable\b|\botg\b|adapter plug|adaptador.*(?:usb|4k|8k|hdmi|vga)|convertidor.*(?:hdmi|vga)|extensor.*hdmi|wireless display/, "cables"],
    [/regleta|toma corriente/, "cables"],
    [/smart ?wa?t?ch|smart\s*w\d|smart band|redmi watch|reloj.*(pulsera|digital|acuatico)/, "smartwatches"],
    [/stylus|lapiz optico|\bpen bp/, "accesorios-tablets"],
    [/writing tablet|pizarra|calculadora|cuaderno|lapicero/, "escolares"],
    [/\btablet\b|honor pad|\bipad\b|blackview (?:link|tab)/, "tablets"],
    [/lentes?.*(?:inteligent|bluetooth|con (?:camara|ia))|lentes con ia/, "lentes-inteligentes"],
    [/\bcelular\b|smartphone|\biphone\b|galaxy [aszm]|redmi (note|\d)|\bnote\s+\d+.*\b(?:gb|5g)\b|moto g/, "celulares"],
    [/\bdji\s+(?:osmo|mic)\b|go ?pro|tripode|gimbal|aro de luz|camara deportiva|camara (?:de )?accion|estabilizador de video/, "foto-video"],
    [/smart camera|camara.*(?:seguridad|vigilancia|espia|wifi|robotizada|robot|ptz|cctv)|\bezviz\b|\bdahua\b|camara ip|foco camara/, "camaras-seguridad"],
    [/tv box|tv stick|fire tv|adaptador.*(z30|z8)|xuper tv/, "tv-box"],
    [/smart tv|televisor|tv a pro|antena.*hdtv/, "televisores"],
    [/parlante|speaker|soundbar|barra de sonido|torre de audio|karaoke/, "parlantes"],
    [/\bradio\b|reproductor.*(?:cd|cassette)/, "radios"],
    [/licuadora|batidor|hervidor|tetera|olla|sarten|exprimidor|cafetera|waflera|freidora|cocina|procesador|hacer hielo|cuchillo|trituradora.*hielo|omeletera|picador|set de te|\bbascula\b|balanza|gramera|kitchen scale|tomatodo|termo|taza|sandwichera|tostadora|refrigerador|maquina.*(?:donas|popcorn)|molino|moledor/, "cocina"],
    [/plancha.*(?:vapor|electrica|\d+\s*w)|lavadora/, "lavanderia"],
    [/calefactor|reloj.*(?:pared|despertador)|toldo|mesa.*plegable|zapat(?:ero|era)|colchon inflable|sofa inflable|exhibidor|ma[cs]etero|humi(?:di)?ficador/, "hogar"],
    [/pantalla.*(?:interactiv[oa]|tactil)|(?:interactiv[oa]|tactil).*pantalla/, "monitores"],
    [/maquina.*barba|depiladora/, "afeitadoras"],
    [/luces rgb|luz rgb/, "iluminacion"],
    [/masajeador|cuidado personal|corrector.*postura|espejo.*tocador/, "cuidado-personal"],
    [/juguete|hidrogel|pistola.*agua|pileta.*ninos|piscina inflable|\blego\b|bebe lloron|juego de mesa|telefono para bebe|\bbingo\b|munec[oa]|peluche/, "juguetes"],
    [/mochila|morral|cartera|billetera|bolso|maleta|lonchera/, "bolsos"],
  ];
  const match = rules.find(([pattern]) => pattern.test(name));
  if (match) return match[1];
  if (/^BT\d/i.test(readableCode)) return "audifonos";
  if (/^CR\d/i.test(readableCode)) return "cargadores";
  if (/^CE\d/i.test(readableCode)) return "celulares";
  const category = normalizeCatalogText(product.category ?? "");
  const fallback: Array<[RegExp, string]> = [
    [/auricular|audio/, "audifonos"], [/parlante/, "parlantes"], [/bateria/, "power-banks"],
    [/regleta|toma corriente/, "cables"],
    [/camara.*seguridad/, "camaras-seguridad"],
    [/perifer/, "accesorios-pc"], [/cocina/, "cocina"], [/ilumin/, "iluminacion"],
    [/hogar/, "hogar"], [/cuidado/, "cuidado-personal"], [/escolar/, "escolares"],
    [/smart ?watch/, "smartwatches"], [/celulares/, "cables"], [/almacenamiento/, "memorias"],
    [/juguete.*sex/, "bienestar-intimo"], [/juguet/, "juguetes"], [/bolso|billetera/, "bolsos"],
  ];
  return fallback.find(([pattern]) => pattern.test(category))?.[1] ?? "otros";
}

export const LEGACY_CATEGORY_ALIASES: Record<string, string> = {
  planchado: "lavanderia", climatizacion: "ventiladores", deporte: "fitness",
  auriculares: "audifonos", "audio-y-sonido": "familia-audio", "parlante-inteligentes": "alexas",
  "dispositivos-portatiles": "familia-moviles", perifericos: "familia-computacion", baterias: "power-banks",
  "accesorios-para-celulares": "familia-carga", "dispositivos-de-almacenamiento": "memorias",
  "smart-watch-y-sus-accesorios": "familia-relojes", "smart-watch-y-sus-complementos": "familia-relojes",
  "entretenimiento-y-multimedia": "familia-tv-videojuegos", "camara-de-seguridad": "camaras-seguridad",
  "accesorios-para-auto": "autos-motos", "utencillos-de-cocina-y-accesorios-de-uso-domestico": "cocina",
  "articulos-para-el-hogar": "familia-hogar", "articulos-para-el-hogar-e-iluminacion": "familia-hogar",
  "accesorios-de-cuidado-personal": "familia-cuidado", "maquina-de-cuidado-personal": "afeitadoras",
  "articulos-escolares": "escolares", "equipaje-bolsos": "bolsos", billetera: "bolsos",
  "juguetes-ninos": "juguetes", laptop: "monitores", "juguetes-sexuales": "bienestar-intimo",
};

export function canonicalCategorySlug(slug: string) { return LEGACY_CATEGORY_ALIASES[slug] ?? slug; }
export function categoryMatches(leaf: string, requested: string) {
  const canonical = canonicalCategorySlug(requested);
  return !canonical || canonical === "all" || leaf === canonical ||
    STOREFRONT_CATEGORIES.some(([slug, , family]) => slug === leaf && `familia-${family}` === canonical);
}

const COLOR = /(?:^|[-\s])(negro|black|blanco|white|azul|blue|rojo|red|rosa|rosado|pink|gris|grey|gray|silver|plateado|dorado|gold|verde|green|cafe|brown|orange|naranja)$/i;
export function variantColor(product: { code: string }) { return product.code.match(COLOR)?.[1] ?? null; }
export function variantGroupKey(product: Classifiable & { id: string; brand?: string | null }) {
  if (!variantColor(product)) return product.id;
  const baseCode = product.code.replace(COLOR, "").toUpperCase();
  const name = normalizeCatalogText(getPublicProductName(product.name))
    .replace(/\b(negro|black|blanco|white|azul|blue|rojo|red|rosa|rosado|pink|gris|grey|gray|silver|plateado|dorado|gold|verde|green|cafe|brown|orange|naranja)\b/g, "")
    .replace(/\b0\d{4,}\b/g, "").replace(/\s+/g, " ").trim();
  return `${baseCode}|${normalizeCatalogText(product.brand ?? "")}|${name}`;
}

export function groupColorVariants<T extends Classifiable & { id: string; brand?: string | null }>(products: T[]) {
  const groups = new Map<string, T[]>();
  for (const product of products) {
    const key = variantGroupKey(product);
    groups.set(key, [...(groups.get(key) ?? []), product]);
  }
  return [...groups.values()];
}
