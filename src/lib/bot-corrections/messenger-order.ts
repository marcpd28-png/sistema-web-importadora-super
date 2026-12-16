import { normalizeProductQuery as normalize } from "../catalog-query";
import { getLinePricing } from "../pricing";
import { isSaleableProduct } from "../product-availability";
import { fingerprintSuperBotEvent as digest } from "../super-bot-security";
import { formatCurrency } from "../utils";
import type { Turn } from "./history";
import { MESSENGER_LIKE, isThumbsUp, type MessengerTurn } from "./messenger-pet";

export const ICE_CODE = "N1434";
export const ICE_RULE = "En Messenger, conservar la máquina de hielo N1434 y la cantidad elegida al recibir 👍, sí, ok o una consulta de envío. Cotizar con stock y precio vigentes y pedir distrito y ciudad sin confirmar un pedido.";
export const ICE_KEY = digest(["messenger-order-v1", ICE_CODE, ICE_RULE]);

type Message = { role: "user" | "assistant"; text: string; image?: boolean };
type Machine = {
  id: string; code: string; name: string; isVisible: boolean; stockUnits: number;
  unitPrice: unknown; wholesalePrice: unknown; wholesaleMinQty: number;
};
type Selection = { quantity: number | null; delivery: boolean };
const model = /\b(?:n\s?1434|tx h334)\b/;
const machine = /\bmaquina (?:para hacer |de )?hielos?\b/;
const shipping = /^(?:(?:y|si|tambien|puede ser|se puede|tienen|tiene|hacen|haces|hay|harias|quiero|cuanto (?:cuesta|sale|es)) )*(?:(?:con|el|de) )?(?:delivery|envios?|despacho|entrega)(?: a domicilio)?(?: por favor)?$/;
const yes = /^(?:si|ok|okay|dale|correcto|exacto|si ese|si esa)(?: por favor)?$/;

function intent(text: string) {
  if (isThumbsUp(text)) return { ack: true };
  const query = normalize(text);
  if (yes.test(query)) return { ack: true };
  if (shipping.test(query)) return { delivery: true };
  const named = model.test(query);
  const sameType = machine.test(query);
  const words = query.replace(model, "").replace(machine, "")
    .replace(/\b(?:hola|es|la|el|del|de|modelo|codigo|quiero|quisiera|deseo|necesito|me|interesa|por|favor|solo|unidad|unidades|und|unds|piezas?)\b/g, " ")
    .replace(/\s+/g, " ").trim();
  const article = sameType && /^(?:un|una)$/.test(words) && !/\b(?:quiero|quisiera|deseo|necesito)\b/.test(query);
  if (article) return { named, sameType };
  const qty = /^(?:un|una|uno)$/.test(words) ? 1 : /^[1-9]\d{0,3}$/.test(words) ? Number(words) : null;
  if (words && !qty) return null;
  return named || sameType || qty ? { named, sameType, qty } : null;
}

// Only buyer turns can choose the item and quantity. A rejection of an
// unrelated item introduced by the assistant does not cancel the selection.
export function iceSelection(history: Message[]): Selection | null {
  let choice: Selection | null = null;
  let assistant = "";
  for (const turn of history) {
    if (turn.role === "assistant") { assistant = turn.text; continue; }
    const refusal = normalize(turn.text).match(/^no quiero (.+)$/)?.[1];
    const prior = normalize(assistant);
    assistant = "";
    if (refusal && prior.includes(refusal) && !model.test(prior) && !machine.test(prior) &&
        !/^(?:eso|nada|mas|ese|esa|ninguno)$/.test(refusal)) continue;
    const value = turn.image ? null : intent(turn.text);
    if (!value) { choice = null; continue; }
    if (value.named) choice ??= { quantity: null, delivery: false };
    if (!choice) continue;
    if (value.qty) choice.quantity = value.qty;
    if (value.delivery) choice.delivery = true;
  }
  return choice;
}

function available(row: Machine) {
  return row.code === ICE_CODE && /\btx h334\b/.test(normalize(row.name)) &&
    machine.test(normalize(row.name)) && isSaleableProduct(row) && Number.isFinite(Number(row.unitPrice));
}

function quote(row: Machine, quantity: number) {
  const wholesale = Number(row.wholesalePrice);
  const { total, quantityLabel } = getLinePricing({
    code: row.code, name: row.name, unitLabel: "unidad", unitPrice: Number(row.unitPrice),
    wholesalePrice: wholesale > 0 && wholesale <= Number(row.unitPrice) && row.wholesaleMinQty > 1 ? wholesale : null,
    wholesaleMinQty: row.wholesaleMinQty, boxPrice: null, unitsPerBox: null,
  }, quantity);
  return [
    quantity === 1 ? "😊 ¡Perfecto! Entiendo que deseas una máquina para hacer hielo."
      : "😊 ¡Perfecto! Entiendo que deseas " + quantity + " máquinas para hacer hielo.",
    "", "🧊 Modelo TX-H334 (N1434)", "📦 Cantidad " + quantityLabel,
    "💰 Total " + formatCurrency(total) + ", sin incluir envío.", "",
    "🚚 Sí, coordinamos delivery y envíos a todo el Perú.", "",
    "¿En qué distrito y ciudad deseas recibir" + (quantity === 1 ? "la" : "las") + "? Así podemos revisar la cobertura y el costo de envío.",
  ].join("\n");
}

export function iceProposal(id: string, messages: Turn[], row: Machine) {
  const index = messages.findIndex(t => t.id === id && t.role === "user" && t.image);
  if (index < 0 || !available(row)) return null;
  const history = messages.slice(0, index);
  const choice = iceSelection(history);
  if (!choice?.quantity || choice.quantity > row.stockUnits || !choice.delivery) return null;
  const preview = quote(row, choice.quantity);
  const evidence = history.filter(m => m.role === "user" && (intent(m.text)?.named ||
    intent(m.text)?.qty || intent(m.text)?.delivery)).slice(-5);
  return {
    key: ICE_KEY, rule: ICE_RULE, preview, productId: row.id, productCode: row.code,
    reason: "El cliente ya eligió la máquina, indicó la cantidad y preguntó por delivery. El adjunto es un Me gusta.",
    count: messages.length, evidence: [...evidence, messages[index]],
    revision: digest([id, ICE_KEY, row.id, preview, messages.map(m => [m.id, m.at, m.text, m.image])]),
  };
}

// The adapter sends the last 12 text turns. Extend only an exact, unique
// window; never read a later reply, another thread or a reset short window.
export function extendHistory(history: Message[], all: Turn[], target?: string) {
  const boundary = target ? all.findIndex(m => m.id === target && m.role === "user" && m.image) : all.length;
  if (history.length !== 12 || boundary < 0) return history;
  // Match the adapter's _clean_text: collapse whitespace before truncation.
  const clean = (text: string) => text.trim().replace(/\s+/gu, " ").slice(0, 4000);
  const indexed = all.slice(0, boundary).map((m, i) => ({ m, i })).filter(({ m }) => m.text);
  const matches = indexed.filter((_, i) => i >= history.length - 1 && history.every((m, j) => {
    const at = indexed[i - history.length + 1 + j].m;
    return m.role === at.role && clean(m.text) === clean(at.text);
  }));
  if (matches.length !== 1 || (target && matches[0] !== indexed.at(-1))) return history;
  return all.slice(0, matches[0].i + 1);
}

export async function iceDecision(input: MessengerTurn, hash: string | null,
  load: () => Promise<{ productId: string; row: Machine | null } | null>,
  extend: (history: Message[]) => Promise<Message[]>,
) {
  const attached = input.hasAttachments || !!input.imageDataUrl;
  if (attached && (hash !== MESSENGER_LIKE || input.attachmentCount !== 1 || (input.imageMessageIds?.length ?? 0) > 1)) return null;
  if (input.productContextCode && input.productContextCode !== ICE_CODE) return null;
  const message = attached && !input.message.trim() ? "👍" : input.message;
  const current = intent(message);
  if (!current || (!current.delivery && !current.ack && !current.qty)) return null;
  const history = input.recentMessages ?? [];
  const turn = { role: "user" as const, text: message };
  let choice = iceSelection([...history, turn]);
  // An earlier quote is only a hint to retrieve the original customer choice.
  // It cannot supply a missing code or quantity by itself.
  if (!choice && !(history.length === 12 && history.some(m =>
    m.role === "assistant" && m.text.includes("Modelo TX-H334 (N1434)") && m.text.includes("sin incluir envío")))) return null;
  const approved = await load();
  if (!approved) return null;
  if (!choice?.quantity && history.length === 12) {
    choice = iceSelection([...await extend(history), turn]);
  }
  if (!choice) return null;
  const { row, productId } = approved;
  if (!row || row.id !== productId || !available(row)) {
    return { text: "Por ahora no puedo confirmar la disponibilidad de la máquina de hielo N1434. ¿Deseas que lo revise un asesor?" };
  }
  if (!choice.quantity) {
    return { text: "¿Cuántas unidades de la máquina para hacer hielo N1434 deseas para revisar el total y el envío?" };
  }
  if (choice.quantity > row.stockUnits) {
    return { text: "No hay suficientes unidades de la máquina de hielo N1434 para esa cantidad. ¿Deseas que un asesor revise la disponibilidad?" };
  }
  return { text: quote(row, choice.quantity) };
}
