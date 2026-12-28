/** Product identity is separate from features and compatibility. A charger
 * called ROBOT is still a charger, and a camera with a microphone is a camera.
 * Shared by the bot/PDF matcher and storefront search before pagination. */
type ProductIdentity = {
  name: string;
  category?: string | null;
  description?: string | null;
  technicalSpecs?: string | null;
};

type Family = { key: string; query: RegExp; name: RegExp; category?: RegExp };
const family = (key: string, words: string, names = words, categories?: string): Family => ({
  key,
  query: new RegExp(`\\b(?:${words})\\b`),
  name: new RegExp(`\\b(?:${names})\\b`),
  category: categories ? new RegExp(`^(?:${categories})$`) : undefined,
});

// Specific compounds precede their component nouns when both start at the
// same position. Do not infer identity from a brand or an ERP category alone.
const FAMILIES: Family[] = [
  family("adult", "juguetes? (?:sexuales?|sex)|vibrador(?:es)?|consolador(?:es)?|dildos?", "vibrador(?:es)?|consolador(?:es)?|dildos?|juguetes? (?:sexuales?|sex)"),
  family("toy", "juguetes?", "juguetes?|munec[ao]s?|peluches?|trompos?|balines? hidrogel|pistola(?: de juguete)? (?:lanza )?(?:agua|hidrogel)|pileta inflable|kit solar [0-9]+ en [0-9]+|hw autos", "juguetes|juguetes ninos|juguetes para ninos"),
  family("robot", "robots?", "(?:camara\\s+)?robots?"),
  family("powerbank", "powerbanks?|power banks?|cargador(?:es)? portatil(?:es)?|baterias? (?:externas?|portatil(?:es)?)", "powerbanks?|power banks?|cargador portatil|bateria (?:externa|portatil)"),
  family("tv-box", "tv box|tv stick|fire tv|gamestick", "tv box|tv stick|fire tv"),
  family("screen", "ecran|pantallas? (?:de )?proyeccion|pantallas? (?:para )?proyector", "ecran|pantallas? (?:ecran|(?:para )?proyector)"),
  family("accessory", "accesorios?|repuestos?|fundas?|estuches?|protector(?:es)?|soportes?|tripodes?|pedestal(?:es)?|base para|correas?|almohadillas?|helices?|receptor(?:es)?|control(?:es)?|mandos?|joysticks?|gamepads?|tintas?|cartuchos?|papel|vasos?|cuchillas?|lentes|cascos?|mousepad|pad mouse|convertidor(?:es)?|tape|tool box|vest|cup|bottle|tomatodo|botellas?"),
  family("cable", "cables?|adaptador(?:es)?|hubs?", "cables?|adaptador(?:es)?|hubs?|adapter"),
  family("charger", "cargador(?:es)?|chargers?", "cargador(?:es)?|chargers?|dado|power adapter", "cargadores"),
  family("battery", "baterias?|batter(?:y|ies)|pilas?"),
  family("drone", "dron|drone|drones", "dron|drone|drones|dji (?:mini|neo|avata|flip|mavic|air)"),
  family("projector", "proyectores?|proyector|projectors?"),
  family("alexa", "alexas?|echo", "(?:parlante )?alexas?(?: echo)?|echo (?:dot|show|spot|pop|studio)", "parlante inteligentes"),
  family("console", "consolas?|videojuegos?|playstation|nintendo|xbox", "consolas?|game ?stick|playstation|nintendo switch|xbox|r36s"),
  family("headphone", "audifonos?|auriculares?|auricular|headsets?|headphones?|earbuds?|airpods?|buds", "audif[io]+nos?|auriculares?|auricular|headsets?|headphones?|earbuds?|earphones?|airpods?|buds|vincha|cuellera|conduccion osea|earcuffs?", "auriculares|audifonos"),
  family("speaker", "parlantes?|altavoces?|altavoz|speakers?|soundbar|partybox", "parlantes?|altavoces?|altavoz|speakers?|soundbar|partybox|party box|barra de sonido|torre de audio", "parlantes"),
  family("microphone", "microfonos?|microphones?|mic", "microfonos?|microphones?|mic|solapero", "microfonos"),
  family("laptop", "laptops?|notebooks?|macbooks?"),
  family("keyboard", "teclados?|keyboards?"),
  family("mouse", "mouse|mause|raton|ratones"),
  family("monitor", "monitores?|monitor|pantallas?|extensor(?:es)? (?:de )?(?:pantalla|screen)", "monitores?|monitor|pantallas?|extensor(?:es)? (?:de )?(?:pantalla|screen)"),
  family("watch", "reloj|relojes|smartwatch|smartwatches|watch|smart band", "reloj|relojes|smart ?watch|smart band|watch", "smart watch"),
  family("tablet", "tablets?|ipad", "tablets?|ipad|honor pad|redmi pad|blackview link", "tablets"),
  family("phone", "celulares?|celular|telefonos?|smartphones?|iphone", "celulares?|celular|telefonos?|smartphones?|iphone|galaxy [aszm][0-9]|redmi (?:note|[0-9])", "celulares"),
  family("tv", "televisores?|televisor|television|televisiones|tvs?", "televisores?|televisor|television|tvs?", "televisores"),
  family("camera", "(?:focos? )?camaras?|cameras?|webcam", "(?:focos? )?camaras?|cameras?|webcam|dashcam", "camara de seguridad|camaras de seguridad"),
  family("memory", "memorias?|microsd|pendrive", "memorias?|micro ?sd(?:xc)?|pendrive|disco (?:duro|solido)|ssd", "dispositivos de almacenamiento"),
  family("router", "routers?|repetidores?|repetidor|extensores?|extensor", "routers?|repetidores?|repetidor|range extender|extensor(?:es)? (?:de )?(?:wifi|senal)"),
  family("fan", "ventiladores?|ventilador|fans?|coolers?", "ventiladores?|ventilador|fans?|coolers?"),
  family("scooter", "scooters?|scoter|scuter|patinetas?"),
  family("printer", "impresoras?|printers?"),
  family("blender", "licuadoras?|blenders?"),
  family("mixer", "batidoras?"),
  family("kettle", "hervidores?|hervidor"),
  family("coffee", "cafeteras?"),
  family("fryer", "freidoras?|air fryer"),
  family("vacuum", "aspiradoras?|vacuum"),
  family("pressure-washer", "hidrolavadoras?"),
  family("blower", "soplador(?:es)?"),
  family("inflator", "inflador(?:es)?|arrancador(?:es)?"),
  family("saw", "motosierras?|sierras?"),
  family("scale", "balanzas?"),
  family("drill", "taladros?"),
  family("dryer", "secadoras?|secadores?|secador"),
  family("shaver", "afeitadoras?|afeitar|rasuradoras?|cortadoras?|trimmer", "afeitadoras?|afeitar|rasuradoras?|cortadoras?|trimmer|cortar (?:pelo|cabello)|corta ?pelos?"),
  family("massager", "masajeadores?|masajeador|masajes?|massagers?", "masajeadores?|masajeador|massagers?"),
  family("light", "lamparas?|linternas?|focos?|reflectores?|luces|iluminacion", "lamparas?|linternas?|focos?|reflectores?|luces|tira led|cinta led|aro led|aro de luz"),
  family("plug", "enchufes?|tomacorrientes?|smart plug"),
  family("radio", "radios?|autoradios?|intercomunicadores?|intercomunicador|walkie|megafonos?"),
  family("bag", "mochilas?|morrales?|morral|bolsos?|carteras?|maletas?"),
];

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9+]+/g, " ").trim();
}

function primaryFamily(text: string, field: "query" | "name") {
  let best: { family: Family; index: number } | undefined;
  for (const item of FAMILIES) {
    const match = item[field].exec(text);
    if (match && (!best || match.index < best.index)) best = { family: item, index: match.index };
  }
  return best?.family;
}

// Let the inbox distinguish a device from a compatible accessory without
// changing the wider collection returned by the storefront and PDF catalog.
export function catalogFamilyKey(text: string, field: "query" | "name" = "query") {
  return primaryFamily(normalize(text), field)?.key;
}

export function exactCatalogFamily(text: string) {
  return FAMILIES.find(item => item.query.exec(text)?.[0] === text)?.key;
}

export function matchesCatalogProductFamily(product: ProductIdentity, query: string): boolean {
  const queryText = normalize(query);
  let requested = primaryFamily(queryText, "query");
  if (requested?.key === "router" && /\bpantallas?\b/.test(queryText)) {
    requested = FAMILIES.find(item => item.key === "monitor");
  }
  // Unrecognized/broad accessory families keep lexical matching; specific
  // accessory requests use their own identity rather than the device name.
  if (!requested || (requested.key === "accessory" && /\baccesorios?\b/.test(queryText))) return true;

  const name = normalize(product.name);
  // A compatibility target never establishes the identity of the product.
  const identity = name.split(/\b(?:para|compatible|compatibles)\b/)[0];
  const head = identity.split(/\b(?:con|with|incluye)\b/)[0];
  const actual = primaryFamily(head, "name");
  if (requested.key === "camera" && /\bfoco camara\b/.test(queryText)) {
    return (actual?.key === "camera" || actual?.key === "light") &&
      /\b(?:focos? (?:con )?camaras?|camaras? (?:de seguridad )?(?:tipo |en forma de )?focos?)\b/.test(identity);
  }

  // Retain the established fan catalogue, including laptop cooling stands
  // and light/fan combinations, but not plain batteries or spare fan parts.
  if (requested.key === "fan" && requested.name.test(identity)) {
    return actual?.key === "fan" || actual?.key === "light" || /\bsoporte con ventilador\b/.test(identity);
  }
  if (requested.key === "tablet" && (/\b(?:writing tablet|pizarra)\b/.test(identity) ||
      /\b(?:lapiz|lapices|stylus|apple pencil|pencil pen)\b/.test(head) && !/\b(?:tablet|ipad)\b.*\b(?:lapiz|stylus|pencil)\b/.test(head))) return false;
  if (requested.key === "headphone" && actual?.key === "monitor" &&
      requested.category?.test(normalize(product.category ?? "")) &&
      /\b(?:bluetooth|bt)\b.*\bpantalla led\b/.test(head)) return true;
  if (requested.key === "monitor" && /\b(?:bluetooth|bt)\b.*\bpantalla led\b/.test(head) &&
      /^(?:auriculares|audifonos)$/.test(normalize(product.category ?? ""))) return false;
  if (actual?.key === requested.key) return true;
  // "Pantalla" spans electronic displays and projection screens. Keep both
  // until the customer states the use; lexical matching still narrows it.
  if (requested.key === "monitor" && actual?.key === "screen" && /\bpantallas?\b/.test(queryText)) return true;
  if (requested.key === "screen" && actual?.key === "monitor" && /\bpantallas?\b/.test(head)
      && /\b(?:proyector(?:es)?|proyeccion)\b/.test(name)) return true;
  if (["robot", "drone"].includes(requested.key) && actual?.key === "toy" && requested.name.test(head)) return true;

  // Only offer a secondary bundle component when a bundle was requested.
  // Keyboard/mouse sets are a common purchase of both full devices. A speaker
  // with included microphones must not replace a request for microphones.
  const wantsBundle = /\b(?:combo|pack|kit|set)\b/.test(queryText);
  const keyboardMouseSet = ["keyboard", "mouse"].includes(requested.key) && ["keyboard", "mouse"].includes(actual?.key ?? "");
  if ((wantsBundle || keyboardMouseSet) && requested.name.test(identity) && /\b(?:combo|pack|kit|set)\b|\+/.test(identity) &&
      actual && !["accessory", "charger", "cable", "battery"].includes(actual.key)) return true;
  if (requested.key === "speaker" && ["microphone", "radio", "alexa"].includes(actual?.key ?? "") && requested.name.test(head)) return true;
  if (requested.key === "mouse" && actual?.key === "keyboard" && /\bair mouse\b/.test(head)) return true;
  if (requested.key === "camera" && actual?.key === "robot" && /\bcamara robot\b/.test(head)) return true;
  if (requested.key === "camera" && actual?.key === "accessory" && /\blentes (?:inteligentes )?con camara\b/.test(identity)) return true;
  if (actual) return false;

  // Abbreviated ERP names (e.g. BT model codes) can use a precise category.
  // A conflicting explicit product name always takes precedence above.
  if (requested.category?.test(normalize(product.category ?? ""))) return true;
  if (requested.key === "massager") {
    return /\b(?:masajeador|masaje|massager)\b/.test(normalize(`${product.description ?? ""} ${product.technicalSpecs ?? ""}`));
  }
  return false;
}

/** A branded model such as DJI Flip can identify a device even if its title
 * omits the generic noun. Do not use descriptions or shelf names as proof. */
export function titleIdentifiesCatalogFamily(name: string, query: string): boolean {
  const family = primaryFamily(normalize(query), "query");
  return Boolean(family && family.key !== "accessory" && matchesCatalogProductFamily({ name }, query));
}
