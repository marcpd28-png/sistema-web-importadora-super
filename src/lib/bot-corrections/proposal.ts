import { matchesProductQuery, normalizeProductQuery, productQueryTerms, productTermAlternatives, type CatalogIdentity } from "../catalog-query";
import { isSaleableProduct } from "../product-availability";
import { fingerprintSuperBotEvent as digest } from "../super-bot-security";
import { failureType, type Turn } from "./history";
import { ambiguousPet, LIKE_KEY, MESSENGER_LIKE, PET_KEY, PET_QUESTION, PET_RULE, recentPetRequest } from "./messenger-pet";

type Candidate = Pick<CatalogIdentity, "id" | "code" | "name">;
type Clue = { turn: Turn; products: Candidate[]; terms: string[]; question?: Turn };
type Incident = { id: string; channel: string; imageHash: string | null };
export type LearnedPhoto = { productId: string | null; productCode: string | null };

const generic = new Set("foto imagen adjunto mando envio aqui asi ese esa esos esas estos estas este mostrado muestra ves ve ver mira sabes cual cuanto cuesta sale valor codigo referencia precio mayor menor porfa gracias ok tipo era".split(" "));
const contradiction = /\b(?:no|tampoco|descarta|equivocado|diferente|cambiar|cambio|otro|otra|olvida)\b/;

function catalogIndex(rows: CatalogIdentity[], messenger: boolean) {
  const codes = new Map<string, CatalogIdentity[]>();
  const words = new Map<string, Set<CatalogIdentity>>();
  for (const row of rows) {
    for (const code of [row.code, row.externalCode]) {
      if (!code) continue;
      const key = normalizeProductQuery(code);
      if (/[a-z]/.test(key) && /\d/.test(key)) codes.set(key, [...(codes.get(key) ?? []), row]);
    }
    for (const term of productQueryTerms([row.name, row.brand, row.category].join(" "))) {
      if (!words.has(term)) words.set(term, new Set());
      words.get(term)!.add(row);
    }
  }
  return (turn: Turn): Clue | null => {
    const text = normalizeProductQuery(turn.text).replace(/\botra (?:foto|vista|imagen)\b/g, " ").trim();
    if (!text) return null;
    const tokens = text.split(" ");
    const matches = new Set<CatalogIdentity>();
    for (let i = 0; i < tokens.length; i++) {
      for (let length = Math.min(5, tokens.length - i); length; length--) {
        const found = codes.get(tokens.slice(i, i + length).join(" "));
        if (found) {
          found.forEach(row => matches.add(row));
          i += length - 1;
          break;
        }
      }
    }

    const blocked = { turn, products: [], terms: [] };
    if (contradiction.test(text) || (messenger && ambiguousPet(text))) return blocked;
    const terms = productQueryTerms(text.replace(/\b\d+ (?:unidades?|uds?|piezas?)\b/g, "")).filter(term => !generic.has(term));
    if (!matches.size) {
      if (!terms.length || !terms.some(term => /[a-z]/.test(term))) return null;
      if (terms.length > 12) return blocked;
      const pool = new Set(productTermAlternatives(terms[0]).flatMap(term => [...(words.get(term) ?? [])]));
      if (!pool.size) return /\d/.test(text) || /\b(busco|quiero|modelo|marca)\b/.test(text) ? blocked : null;
      // Require the description to match the identity itself, not an accessory
      // that merely mentions the requested model in its technical specs.
      for (const row of pool) {
        if (matchesProductQuery({ ...row, description: null, technicalSpecs: null }, terms.join(" "))) matches.add(row);
        if (matches.size > 3) return blocked;
      }
      if (terms.length < 2 && !/\d/.test(terms[0])) return blocked;
    } else {
      // Key explicit product references by their complete, catalog-owned codes.
      terms.splice(0, terms.length, ...[...matches].map(row => row.code));
    }
    if (!matches.size || matches.size > 3 || [...matches].some(row => !isSaleableProduct(row))) return blocked;
    const products = [...matches].map(({ id, code, name }) => ({ id, code, name })).sort((a, b) => a.code.localeCompare(b.code));
    return { turn, products, terms: terms.sort() };
  };
}

export function confirmation(products: Candidate[]) {
  const names = products.map(p => `${p.name} (${p.code})`);
  if (names.length === 1) return `¿Te refieres a ${names[0]}? Si me lo confirmas, reviso los detalles de ese modelo.`;
  return `¿Cuál de estos modelos corresponde a tu foto?\n${names.map(name => "• " + name).join("\n")}`;
}

export function photoKey(channel: string, hash: string) {
  return digest(["photo-v1", channel, hash]);
}

export function proposeCorrection(
  incident: Incident, messages: Turn[], rows: CatalogIdentity[], learned?: LearnedPhoto | null,
) {
  const index = messages.findIndex(turn => turn.id === incident.id && turn.role === "user" && turn.image);
  if (index < 0) return null;
  const photo = messages[index];
  if (incident.channel === "messenger" && incident.imageHash === MESSENGER_LIKE) {
    const request = recentPetRequest(messages.slice(0, index));
    if (!request) return {
      key: LIKE_KEY, rule:"Tratar un Me gusta de Messenger como reacción y conservar el texto que lo acompaña.",
      preview:"¡Gracias! 😊", reason:"El adjunto es un 👍. Para retomar una consulta específica, crea una respuesta con las palabras del cliente.",
      evidence: messages.slice(Math.max(0,index-5), index+1), productId:null, productCode:null,
      count:messages.length, canRecoverImage:false,
      revision:digest([incident.id, LIKE_KEY, messages.map(m=>[m.id,m.at,m.text,m.image])]),
    };
    return {
      key: PET_KEY, rule: PET_RULE, preview: PET_QUESTION,
      reason: "El archivo es el Me gusta de Messenger. El cliente no confirmó un dispensador.",
      evidence: messages.slice(messages.indexOf(request), index + 1).filter(turn => turn.role === "user"),
      productId: null, productCode: null, count: messages.length, canRecoverImage: false,
      revision: digest([incident.id, PET_KEY, messages.map(m => [m.id, m.at, m.text, m.image])]),
    };
  }
  const lookup = catalogIndex(rows, incident.channel === "messenger");
  let before: Clue | null = null;
  let later: Clue | null = null;
  // Never bind a nearby conversation about a different photo to this one.
  // Still read the entire timeline for the revision check and evidence.
  for (let i = 0; i < messages.length; i++) {
    const turn = messages[i];
    if (turn.role !== "user") continue;
    // A second view explicitly requested by the bot is still the same topic.
    if (i < index && turn.image) {
      const reply = messages[i + 1];
      if (reply?.role !== "assistant" || !failureType(reply.text)) before = null;
    }
    if (i > index && turn.image) break;
    const previous = messages[i - 1];
    const confirms = previous?.role === "assistant" && /^(?:si|si ese|si esa|ese mismo|esa misma|correcto|exacto)$/.test(normalizeProductQuery(turn.text));
    const reference = confirms ? lookup(previous) : null;
    const clue = reference?.products.length === 1
      ? { ...reference, turn, question: previous }
      : lookup(turn);
    if (!clue) continue;
    if (i <= index) before = clue;
    else if (!later) later = clue;
    else if (later.products.length && (!clue.products.length || !clue.products.some(p => later?.products.some(q => p.id === q.id)))) {
      later = { turn, products: [], terms: [] };
    }
  }

  const evidence = [before?.question, before?.turn, photo, later?.question, later?.turn].filter((turn, pos, all): turn is Turn =>
    Boolean(turn) && all.indexOf(turn) === pos);
  const result = (key: string, rule: string, preview: string, reason: string, product?: Candidate) => ({
    key, rule, preview, reason, evidence, productId: product?.id ?? null, productCode: product?.code ?? null,
    count: messages.length,
    canRecoverImage: !incident.imageHash && !before && later?.products.length === 1,
    revision: digest([incident.id, key, rule, preview, messages.map(m => [m.id, m.at, m.text, m.image])]),
  });

  const conflict = before?.products.length && later && !later.products.some(p => before?.products.some(q => p.id === q.id));
  if (before?.products.length && !conflict) {
    const { products, terms } = before;
    return result(digest(["context-v1", incident.channel, terms, products]),
      `Si no se reconoce la foto y el cliente ya mencionó o confirmó la misma referencia, preguntar por ${products.map(p => p.code).join(", ")}. Comprobar antes que siga disponible.`,
      confirmation(products), "La referencia del chat coincide con el catálogo. La foto por sí sola no confirma el modelo.",
      products.length === 1 ? products[0] : undefined);
  }

  // A later clarification is evidence for this exact file only. Never use it
  // as if the customer had already named the item in a different conversation.
  if (incident.imageHash && !before) {
    const product = learned
      ? rows.find(row => row.id === learned.productId && row.code === learned.productCode && isSaleableProduct(row))
      : later?.products.length === 1 ? later.products[0] : undefined;
    if (product) {
      return result(photoKey(incident.channel, incident.imageHash),
        `Solo al recibir el mismo archivo y sin otra referencia del cliente, preguntar si corresponde a ${product.code}.`,
        confirmation([product]), "El cliente precisó el producto después de la foto. Se conserva solo una huella exacta del archivo.", product);
    }
  }

  const uncertain = Boolean(before);
  return result(digest(["detail-v1", incident.channel, uncertain]),
    uncertain
      ? "Si los datos son ambiguos o no coinciden con el catálogo, pedir el detalle que diferencia el modelo."
      : "Si solo hay una foto sin identificar y falta una referencia útil, preguntar por el uso o el anuncio.",
    uncertain
      ? "Para distinguir el modelo de la foto, ¿qué característica te interesa o qué dice su etiqueta?"
      : "¿Para qué sirve el producto de la foto? Si lo viste en un anuncio, también puedes enviarme el enlace.",
    conflict ? "Las referencias del cliente se contradicen. No se asociará ningún producto."
      : !before && later?.products.length === 1
        ? `El cliente aclaró después que era ${later.products[0].code}. No se pudo verificar el archivo original para reconocerlo en otro chat.`
        : "No hay evidencia suficiente para vincular la foto con un modelo disponible. Se propone una pregunta más concreta.");
}
