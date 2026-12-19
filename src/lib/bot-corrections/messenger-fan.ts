import { normalizeProductQuery as normalize } from "../catalog-query";
import { isSaleableProduct } from "../product-availability";
import { fingerprintSuperBotEvent as digest } from "../super-bot-security";
import { formatCurrency } from "../utils";
import type { Turn } from "./history";
import type { MessengerTurn } from "./messenger-pet";

export const FAN_CODE = "N2527";
export const FAN_RULE = "En Messenger, ofrecer el MG-0816-V como alternativa al ventilador de torre. Verificar precio y stock. Solo identificar Taurus por la foto revisada o si el cliente lo menciona.";
export const FAN_KEY = digest(["messenger-fan-v1", FAN_CODE, FAN_RULE]);

type Fan = {
  id: string; code: string; name: string; unitPrice: unknown; wholesalePrice: unknown;
  wholesaleMinQty: number; stockUnits: number; isVisible: boolean;
};

export type FanReply = { text: string; photoCode?: string };
type Source = "photo" | "taurus" | "category";

const question = "¿Te gustaría que te muestre una foto de este modelo o buscas exclusivamente el Taurus?";
const generalQuestion = "¿Te gustaría que te muestre una foto de este modelo?";
const model = "ventilador torre MG-0816-V (N2527)";
const price = /^(?:y |el |su |cual es el )?(?:precio|precios|cuanto cuesta|cuanto esta|cuanto sale)(?: por favor)?$/;

// Reject other brands, explicit selections, negations, quantities and service requests.
function request(text: string): Source | null {
  const words = normalize(text);
  if (!/\bventilador(?:es)? (?:de |tipo )?torre\b/.test(words)) return null;
  const rest = words.replace(/\b(?:ventilador|ventiladores|de|tipo|torre|marca|taurus|hola|buenas|tardes|busco|quiero|quisiera|necesito|un|el|por|favor|precio|precios|cual|es|su|cuanto|cuesta|esta|sale|tienen|venden|informacion|me|interesa|sobre)\b/g, "");
  return rest.trim() ? null : words.includes("taurus") ? "taurus" : "category";
}

function valid(row: Fan) {
  return row.code === FAN_CODE && /\bventilador (?:de )?torre mg 0816 v\b/.test(normalize(row.name)) &&
    isSaleableProduct(row) && Number.isFinite(Number(row.unitPrice));
}

function offer(row: Fan, source: Source) {
  const intro = source === "photo" ? "😊 Veo que buscas un ventilador de torre Taurus como el de tu foto."
    : source === "taurus" ? "😊 Entiendo que buscas un ventilador de torre Taurus."
    : "😊 Si buscas un ventilador de torre, tenemos esta opción.";
  const wholesale = Number(row.wholesalePrice);
  const minimum = row.wholesaleMinQty;
  const showWholesale = wholesale > 0 && wholesale <= Number(row.unitPrice) &&
    Number.isInteger(minimum) && minimum > 1 && minimum <= row.stockUnits;
  return [
    intro,
    (source === "category" ? "El " : "Actualmente tenemos otra opción, el ") + model + ", con doble ventilación y función de nebulización.",
    "💰 Precio unitario " + formatCurrency(Number(row.unitPrice)) +
      (showWholesale ? "\n📦 Por mayor " + formatCurrency(wholesale) + " por unidad desde " + minimum + " unidades." : ""),
    source === "category" ? generalQuestion : question,
  ].join("\n\n");
}

// Only a server-side review of the original image can teach a brand. Category
// words alone must never make the catalog alternative an exact visual match.
export function fanProposal(id: string, messages: Turn[], imageHash: string, row: Fan) {
  const index = messages.findIndex(m => m.id === id && m.role === "user" && m.image);
  if (index < 0 || !valid(row)) return null;
  const before = messages.slice(0, index).findLast(m => m.role === "user");
  const after = messages.slice(index + 1).find(m => m.role === "user");
  if (!before || before.image || !request(before.text) || !after || after.image || !request(after.text)) return null;
  const preview = offer(row, "photo");
  return {
    key: FAN_KEY, rule: FAN_RULE, preview, productId: row.id, productCode: row.code,
    reason: "La foto revisada muestra un Taurus. El MG-0816-V es una alternativa de la tienda.",
    count: messages.length, evidence: [before, messages[index], after],
    revision: digest([id, FAN_KEY, imageHash, row.id, preview, messages.map(m => [m.id, m.at, m.text, m.image])]),
  };
}

type Approved = { imageHash: string; productId: string; row: Fan };

// Photos get a brand only on an exact match. A text-only price follow-up may
// refer to the previous offer, but never to an unrelated earlier product.
export async function fanDecision(
  input: MessengerTurn, imageHash: string | null, load: () => Promise<Approved | null>,
): Promise<FanReply | null> {
  const attached = input.hasAttachments || !!input.imageDataUrl;
  const text = normalize(input.message);
  const last = input.recentMessages?.at(-1);
  const previous = last?.role === "assistant" && last.text.includes(model) ? last.text : "";
  const offered = previous.endsWith(question) || previous.endsWith(generalQuestion);
  let source = request(text);
  let show = false;
  if (attached) {
    if (!imageHash || input.attachmentCount !== 1 || (input.imageMessageIds?.length ?? 0) > 1) return null;
    if (text && !source && !price.test(text) && !/^(foto|imagen|adjunto)$/.test(text)) return null;
    source = "photo";
  } else if (offered && /^(?:si|claro|dale|ok|(?:si )?(?:mandame|enviame|muestrame|quiero ver)(?: la| una)?(?: foto)?|(?:si )?(?:la )?foto)(?: por favor)?$/.test(text)) {
    show = true;
  } else if (offered && (price.test(text) || source === "category")) {
    source = previous.endsWith(question) ? "taurus" : "category";
  } else if (!source && price.test(text) && !input.productContextCode) {
    const prior = input.recentMessages?.findLast(m => m.role === "user");
    if (prior && !prior.image) source = request(prior.text);
  }
  if (!show && !source) return null;
  const approved = await load();
  if (!approved || (attached && imageHash !== approved.imageHash)) return null;
  const { row } = approved;
  if (row.id !== approved.productId || !valid(row)) {
    return { text: "Por ahora no puedo confirmar la disponibilidad del MG-0816-V. ¿Quieres que revise otras opciones?" };
  }
  if (show) return { text: "Esta es la alternativa de nuestra tienda, el " + model + ".", photoCode: row.code };
  return { text: offer(row, source!) };
}
