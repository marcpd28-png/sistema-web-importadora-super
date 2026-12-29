import { hasType, singleField } from "./astra-attribute-search";
import { briefOptions, deliveryDestination } from "./astra-brief-offer";
import type { identities } from "./astra-catalog-retrieval";
import { words } from "./astra-policy";
import { normalizeRequest, plainCustomer, protectedInquiry, reelQuestion, windowMs } from "./astra-sales-context";
import { stockAlternatives } from "./astra-stock-alternative";
import { getPublicProductName } from "./product-name";
import type { Turn } from "./whatsapp-draft";

type Row = Awaited<ReturnType<typeof identities>>[number];
type Item = Pick<Row, "name" | "code"> & { technicalSpecs?: string | null };
const name = (item: { name: string }) => words(getPublicProductName(item.name));
const leads = {
  available: "Hay stock en el catálogo. Para recojo, falta confirmar la disponibilidad en el local.",
  original: "La ficha corresponde al original. No tengo confirmada una réplica.",
  tripod: "Como alternativa, este trípode tiene seguimiento facial.",
  solar: "Te propongo uno de pedestal. En esta opción no tengo confirmado el panel solar.",
  game: "Si te sirve una alternativa al visor de realidad virtual, tengo esta consola con mandos.",
  eilik: "Si buscabas el Eilik, te propongo otro robot de compañía.",
  checkEilik: "Parece que buscas el robot Eilik. Tengo esta opción.",
  similar: "Como alternativa, tengo este modelo.",
  pet: "Estos son robots de compañía.",
  largerFan: "Si puedes prescindir del gancho, tengo este ventilador de pedestal.",
  clip: "Este modelo tiene gancho. Falta confirmar si sirve para sujetarlo a la ropa.",
  clipPower: "Este tiene gancho. Falta confirmar la sujeción a la ropa y la potencia de 40 o 50 W.",
  stand: "Tengo esta opción de pedestal de 16 pulgadas. No tengo confirmados los 40 o 50 W.",
  cooler: "Se venden por unidad. El enfriador incluye humidificador. No tengo una temperatura de enfriamiento confirmada.",
  photos: "Te muestro los modelos que pude verificar de tu lista.",
  fewerPhotos: "De tu lista, solo pude verificar estas opciones con stock y foto.",
  designs: "Te muestro una selección de Echo Dot Kids con stock.",
  designsVideo: "No tengo un video verificado. Te muestro opciones de Echo Dot Kids disponibles.",
  deadline: "Aún no puedo confirmar la entrega para esa fecha. Hay que verificar la cobertura y el plazo.",
  unreadablePhoto: "No pude verificar el adjunto. Por lo que escribiste, te propongo esta opción.",
  speakerOptions: "No pude confirmar el modelo del video. Estas son opciones de parlantes disponibles.",
  fanMeasurements: "No puedo confirmar el tamaño solo por la foto. Te mostré estos dos ventiladores.",
  headphones: "Estos audífonos tienen cancelación activa de ruido.",
};
export type Lead = keyof typeof leads;
type Kind = Lead | "kids" | "smart" | "camera" | "larger" | "substitute" | "iceMaker" | "videoPrice";
type Request = { kind: Kind; keys?: string[]; source?: string };
const tv = /\b(?:smart tv|tv smart)\b/;
const robot = /^(?:sq )?(?:mini )?robot inteligente (?:emo ?[12]|looi|loona|ebo se)$/;
const pedestal = (r: Item) => /^ventilador\b/.test(name(r)) && hasType(r.name, "pedestal", r.technicalSpecs);
const game = (r: Item) => /^(?:pla |sq )?consola\b/.test(name(r)) &&
  /\b(?:dos|2) mandos\b/.test(words(singleField(r.technicalSpecs, "incluye")));
const tripod = (r: Item) => /\btripode\b/.test(name(r)) && /^facial\b/.test(singleField(r.technicalSpecs, "seguimiento"));
const clip = (r: Item) => /^(?:mini )?ventilador con gancho\b/.test(name(r));
const fan16 = (r: Item) => pedestal(r) && /\b16\s*(?:"|″|pulgadas?\b)/.test(r.name.toLowerCase());
const cooler = (r: Item) => /^ventilador enfriador de aire\b/.test(name(r)) &&
  /\bhumidificador\b/.test(singleField(r.technicalSpecs, "incluye")) &&
  !/\b(?:no|sin|opcional)\b/.test(singleField(r.technicalSpecs, "incluye"));
const original = (r: Item) => /^parlante jbl charge 6 original\b/.test(name(r));
const dotKids = (r: Item) => /^(?:asistente )?alexa echo dot\b.*\bkids\b/.test(name(r)) &&
  !/\b(?:base|soporte|funda|cable|adaptador|repuesto)\b/.test(name(r));
const iceMaker = /^(?:maquina (?:(?:para |de )?hacer |de )hielo|fabricadora de hielo|ice maker)\b/;
function musicHours(r: Item) {
  if (!/\baudifonos?\b/.test(name(r)) ||
      !/^anc (?:para escucha|y modo ambiente)\b/.test(singleField(r.technicalSpecs, "cancelación de ruido"))) return 0;
  const duration = /^hasta ([1-9]\d?) horas de musica$/.exec(words(singleField(r.technicalSpecs, "autonomía")));
  return duration ? Number(duration[1]) : 0;
}
const deskAndTower = (items: Item[]) => items.length === 2 &&
  items.every(r => /^ventilador\b/.test(name(r))) &&
  items.some(r => /\bescritorio\b/.test(name(r))) && items.some(r => /\btorre\b/.test(name(r)));

// Recheck changing attributes on the live cards, including those inferred
// from specifications. No customer text is used as a sales claim.
export function followUpLead(key: Lead, cards: Item[]) {
  if (!cards.length) return;
  const first = cards[0];
  if (key === "headphones") {
    const hours = musicHours(first);
    if (hours && cards.length === 1) return leads.headphones + " Hasta " + hours +
      " horas de música. La duración con la cancelación activada puede variar.";
    return;
  }
  if (key === "unreadablePhoto" && !cards.every(c => iceMaker.test(name(c)))) return;
  if (key === "speakerOptions" && !cards.every(c => /\b(?:parlante|bocina)s?\b/.test(name(c)))) return;
  if (key === "fanMeasurements" && !deskAndTower(cards)) return;
  if ((key === "tripod" && !tripod(first)) || (key === "game" && !game(first)) ||
      ((key === "designs" || key === "designsVideo") && !cards.every(dotKids)) ||
      (key === "original" && !original(first)) || (key === "stand" && !fan16(first)) ||
      ((key === "solar" || key === "largerFan") && !pedestal(first)) ||
      ((key === "clip" || key === "clipPower") && !clip(first)) ||
      ((key === "eilik" || key === "pet") && !cards.every(c => robot.test(name(c)))) ||
      (key === "cooler" && !cooler(first))) return;
  return leads[key];
}

export function followUpRequest(q: string, turns: Turn[], count: number, history: number): Request | undefined {
  const appliance = q.replace(/^(?:informacion (?:sobre|de)|tienen?|busco|quiero|precio (?:de|del)|cuanto cuesta) /, "")
    .replace(/^(?:una|la) /, "").replace(/ (?:precio|costo)$/, "");
  if (iceMaker.exec(appliance)?.[0] === appliance) return { kind: "iceMaker" };
  const subject = q.replace(/^(?:consulta |precio (?:del? |de la )?|quiero |kiero |busco |tienen? )/, "")
    .replace(/^(?:un|una|el|la) /, "");
  if (/^(?:alexa|echo) kids$/.test(subject)) return { kind: "kids" };
  if (/^(?:smart tv|tv smart|televisor smart)$/.test(subject)) return { kind: "smart" };
  if (/^por la camara (?:digital )?para nin[ao]s?$/.test(q)) return { kind: "camera" };
  if (/^ventilador por unidad y (?:tambien )?(?:con )?aire frio(?: que bota)?(?: por unidad)?$/.test(subject))
    return { kind: "cooler" };
  if (/^(?:que modelos tienen? )?(?:(?:asi|haci) como mascotas|robots? (?:tipo )?mascotas?)$/.test(q)) return { kind: "pet" };
  if (/^robot (?:elim )?elik$/.test(q)) return { kind: "eilik" };
  const withClip = /^(?:(?:tipo )?asi |(?:busco |quiero |un )?(?:mini )?ventilador )?con (?:clip|gancho) (?:para (?:engancharlo en |sujetarlo a )?(?:mi |la )?ropa)(?: (?:y ventilador )?de 40 ?w o 50 ?w)?$/.test(q);
  if (withClip) return { kind: q.endsWith("w") ? "clipPower" : "clip" };
  const context = turns.slice(count, history + 1);
  const recent = (t: Turn) => t.status !== "deleted" && t.status !== "failed" &&
    turns[0].createdAt.getTime() - t.createdAt.getTime() <= windowMs;
  let index = 0;
  while (context[index]?.astraReply && context[index].outgoingPhoto && recent(context[index]) &&
         !context[index].content.includes("S/")) index++;
  const last = context[index];
  if (!last?.astraReply || last.direction !== "OUTBOUND" || !recent(last)) return;
  const text = last.content.trim();
  if (text === reelQuestion && /^(?:(?:[a-z]{2,18} ){1,3}y )?(?:me interesa|busco|quiero) (?:un |una )?(?:parlante(?: o bocina)?|bocina)$/.test(q) &&
      !/\b(?:no|sin|nunca|solo|para|marca|pero|otro|gratis|descuento)\b/.test(q))
    return { kind: "speakerOptions" };
  if (/^(?:yo )?(?:esos modelos|los modelos)\b.{0,95}\b(?:vi|compre)\b.{0,48}\baudifonos$/.test(q) &&
      text.startsWith("Encontré varias opciones.") && !/\b(?:no|cambio|falla|malogrado|devolver)\b/.test(q)) {
    // A prior sale is not a new quantity. Recover preferences only from
    // the customer's own recent request, without crossing a staff reply.
    for (const t of context.slice(index + 1)) {
      if (!recent(t) || t.media || (t.direction === "OUTBOUND" && !t.astraReply)) break;
      if (t.direction !== "INBOUND") continue;
      if (t.senderType !== "CUSTOMER" || protectedInquiry(t.content)) break;
      const asked = normalizeRequest(plainCustomer(t));
      if (!/\baudifonos\b/.test(asked)) continue;
      if (/\bcancelacion (?:activa )?de ruido\b/.test(asked) && /\b(?:dure mucho|larga duracion|mucha bateria)\b/.test(asked) &&
          !/\b(?:sin|no quiero|no sean|excepto|menos de|presupuesto|soles|solo|unicamente)\b|\d/.test(asked)) {
        const brands = asked.match(/\b(?:super|samsung|sony)\b/g);
        if (brands?.length) return { kind: "headphones", keys: [...new Set(brands)] };
      }
      break;
    }
  }
  if (/^Alexa Echo Dot Kids esférico a S\/ [\d,.]+ por unidad\. Diseños disponibles según catálogo, /i.test(text) &&
      /^(?:(?:estos modelos tienen?|tienen? estos modelos|que disenos tienen?)(?: tienen? (?:algun |un )?(?:video|videito))?|tienen? (?:algun |un )?(?:video|videito))$/.test(q))
    return { kind: /\b(?:video|videito)\b/.test(q) ? "designsVideo" : "designs" };
  const prior = context[index + 1];
  if (/^(?:o )?(?:si hay )?de (?:escrito|escritorio|mesa)(?: tambien puede ser)?$/.test(q) &&
      prior?.direction === "INBOUND" && prior.senderType === "CUSTOMER" && !prior.media && recent(prior) &&
      /^(?:(?:estoy buscando|quiero|busco) )?(?:un )?ventilador de (?:pie|pedestal) de 16(?: pulgadas)?(?: o 18(?: pulgadas)?)? de 40 ?w o 50 ?w$/.test(normalizeRequest(plainCustomer(prior))) &&
      text.endsWith("¿Me cuentas un poquito más sobre lo que necesitas?")) return { kind: "stand" };
  // A "sí" alone can resume only an explicit question from Astra, with
  // the full product title bound back to a unique catalog record.
  const offer = /^El producto del video es ([^\n]{3,105})\. Por ahora (?:no está disponible\. ¿Te muestro una alternativa similar\?|está agotado\.(?: 😔)?\n¿Qué característica te interesa más\? Con ese dato puedo buscar otra opción\.)$/.exec(text);
  const forPlay = /^(?:alguna )?otra opcion (?:es )?para (?:jugar|mi hij[oa] (?:para )?que juegue)$/.test(q);
  if (offer && (/^(?:si(?: esta bien| por favor)?|dale|claro|de acuerdo|otra opcion|(?:si por favor )?que otro modelo tienes?)$/.test(q) ||
      forPlay)) {
    if (forPlay && !/\bvirtual reality helmet\b/.test(words(offer[1]))) return;
    return { kind: "substitute", source: words(offer[1]) };
  }
  const keys = [...text.matchAll(/\(([a-z0-9_-]{2,64})\) (?:·|a) S\/ [\d,.]+(?: por unidad)?(?=\.| · |$)/gim)].map(m => m[1]);
  if (!keys.length || keys.length !== (text.match(/(?:·|a) S\//g) ?? []).length || new Set(keys).size !== keys.length) return;
  if (keys.length === 2 && /^(?:este producto )?(?:que tamano tiene|que medidas tiene|cuanto mide)(?: es grande)?$/.test(q))
    return { kind: "fanMeasurements", keys };
  const sold = /^El producto del video es ([^\n]{3,105})\. Por ahora está agotado\.(?: 😔)?\nComo alternativa tengo en stock /.exec(text);
  if (sold && keys.length === 1 &&
      /^(?:sale|lo vi|aparece) en (?:sus |tus |el |un )?videos?(?: de (?:tik tok|tiktok|facebook|instagram))?(?: cuanto (?:estaba|esta|costaba)(?: su precio)?| que precio tiene)?$/.test(q))
    return { kind: "videoPrice", source: words(sold[1]) };
  const photos = /^(?:(?:quiero|quisiera|puedo) ver (?:en )?(?:imagen(?:es)?|fotos?)|(?:mandame |enviame )?(?:fotos?|imagen(?:es)?) de) (?:los |las )?(2|3|dos|tres) modelos(?: fotos?)?$/.exec(q);
  if (photos && keys.length === (/^(?:dos|2)$/.test(photos[1]) ? 2 : 3)) return { kind: "photos", keys };
  if (keys.length !== 1) return;
  const deadline = /^(?:quiero saber )?si llega (?:max |maximo |hasta )?(?:el )?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|hoy|manana)(?: a ([a-z]+(?: [a-z]+){0,2}?))?(?: si+ (?:ese|esa|este|esta))?$/.exec(q);
  if (/\n¿Es (?:este )?el modelo que buscas\?$/.test(text) && deadline &&
      (!deadline[1] || deliveryDestination(deadline[1])))
    return { kind: "deadline", keys };
  if (/^(?:ya |aun )?(?:esta disponible|hay stock|lo tienen)(?: en (?:la )?tienda)?$/.test(q)) return { kind: "available", keys };
  if (/^informacion (?:de |sobre )?la replica$/.test(q)) return { kind: "original", keys };
  if (/^(?:(?:una?|otro|otra) )?mas grande$/.test(q)) return { kind: "larger", keys };
}

type Picked = { items: Row[]; lead?: Lead; alternative?: boolean; photos?: boolean; pool?: boolean; unavailable?: Row };
export function followUpSelection(request: Request, available: Row[], catalog: Row[], limit: number): Picked | undefined {
  const cap = (items: Row[]) => items.slice(0, Math.min(limit, 2));
  const one = (row: Row | undefined, lead?: Lead, alternative = false) =>
    row && { items: [row], lead, alternative };
  const fromKey = (key: string) => {
    const matches = available.filter(r => r.code === key);
    if (matches.length === 1) return matches[0];
  };
  const previous = request.keys?.length === 1 ? fromKey(request.keys[0]) : undefined;
  const kind = request.kind;
  if (kind === "headphones") {
    const matches = available.filter(r => musicHours(r) > 0 && request.keys?.some(b => name(r).split(" ").includes(b)));
    return one(matches.sort((a, b) => musicHours(b) - musicHours(a))[0], "headphones");
  }
  if (kind === "speakerOptions") {
    const items = briefOptions({ query: "parlante", cheap: false }, available, limit)?.items;
    if (items?.length) return { items, lead: kind };
  }
  if (kind === "fanMeasurements" && limit >= 2 && request.keys) {
    const items = request.keys.map(fromKey).filter((r): r is Row => !!r);
    if (deskAndTower(items)) return { items, lead: kind };
  }
  if (kind === "deadline") return one(previous, "deadline");
  if (kind === "iceMaker") {
    const items = cap(available.filter(r => iceMaker.test(name(r)) &&
      !/\b(?:molde|triturador|trituradora|raspadillera|cuchilla|bolsa|repuesto|bandeja|accesorio|filtro)\b/.test(name(r))));
    if (items.length) return { items };
  }
  if (kind === "designs" || kind === "designsVideo") {
    const items = cap(available.filter(dotKids));
    if (items.length) return { items, lead: kind };
  }
  if (kind === "available" && previous) return one(previous, "available");
  if (kind === "original" && previous && original(previous)) return one(previous, "original", true);
  if (kind === "photos" && request.keys && request.keys.length <= limit) {
    const items = request.keys.map(fromKey).filter((x): x is Row => !!x);
    if (items.length) return { items, photos: true, lead: items.length === request.keys.length ? "photos" : "fewerPhotos" };
  }
  if (kind === "larger" && previous) {
    if (clip(previous)) return one(available.find(fan16), "largerFan", true);
    const pool = /^piscina inflable (\d+) (\d+) (\d+)cm\b/;
    const size = pool.exec(name(previous));
    if (size) {
      const bigger = available.find(item => {
        const candidate = pool.exec(name(item));
        return candidate && [1, 2, 3].every(i => Number(candidate[i]) >= Number(size[i])) &&
          Number(candidate[1]) > Number(size[1]);
      });
      return bigger ? one(bigger, "similar", true) : { items: [previous], pool: true };
    }
  }
  if (kind === "kids") {
    const devices = available.filter(r => /^(?:asistente )?alexa echo (?:dot|pop)\b.*\bkids\b/.test(name(r)));
    const items = ["pop", "dot"].flatMap(t => devices.filter(d => name(d).includes("echo " + t)).slice(0, 1));
    if (items.length) return { items: cap(items) };
  }
  if (kind === "smart") {
    const items = cap(available.filter(r => tv.test(name(r)) && !/\b(?:control|mando|soporte|stick|box|cable|adaptador|repuesto)\b/.test(name(r))));
    if (items.length) return { items };
  }
  if (kind === "camera") return one(available.find(r => /^camara para ninos multimedia$/.test(name(r))));
  if (kind === "clip" || kind === "clipPower") return one(available.find(clip), kind, true);
  if (kind === "stand") return one(available.find(fan16), "stand", true);
  if (kind === "cooler") {
    const air = available.find(cooler);
    if (air) return { items: cap([air, ...available.filter(fan16)]), lead: "cooler" };
  }
  const companions = () => available.filter(r => robot.test(name(r)) && !/\bebo se\b/.test(name(r)))
    .sort((a, b) => Number(!/\bemo ?[12]\b/.test(name(a))) - Number(!/\bemo ?[12]\b/.test(name(b))));
  if (kind === "pet" || kind === "eilik") {
    const items = companions();
    if (kind === "eilik") {
      const eilik = available.find(r => /^(?:sq )?mini robot inteligente eilik$/.test(name(r)));
      return eilik ? one(eilik, "checkEilik", true) : one(items[0], kind, true);
    }
    if (items.length) return { items: cap(items), lead: kind };
  }
  if (kind !== "substitute" && kind !== "videoPrice") return;
  const originals = catalog.filter(r => name(r) === request.source);
  if (originals.length !== 1) return;
  const originalRow = originals[0];
  const restored = available.find(r => r.id === originalRow.id);
  if (restored) return one(restored, "available");
  if (kind === "videoPrice")
    return originalRow.stockUnits <= 0 ? { items: [], unavailable: originalRow } : undefined;
  const title = name(originalRow);
  if (/^ventilador\b.*\bpanel solar\b/.test(title)) {
    const solar = available.find(r => /^ventilador (?:\w+ )?con panel solar\b/.test(name(r)) &&
      !/\b(?:sombrero|gorro|auto|cuello|ropa|mini|foco)\b/.test(name(r)));
    return solar ? one(solar, "similar", true) : one(available.find(fan16), "solar", true);
  }
  if (/\btripode con seguimiento facial\b/.test(title)) return one(available.find(tripod), "tripod", true);
  if (/\bvirtual reality helmet\b/.test(title)) return one(available.find(game), "game", true);
  if (/^(?:sq )?mini robot inteligente eilik$/.test(title))
    return one(companions()[0], "eilik", true);
  return one(stockAlternatives(originalRow, available)[0], "similar", true);
}
