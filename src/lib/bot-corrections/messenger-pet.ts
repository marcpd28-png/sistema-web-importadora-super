import { normalizeProductQuery } from "../catalog-query";
import { fingerprintSuperBotEvent as digest } from "../super-bot-security";

// Exact bytes of Messenger's blue thumbs-up, not a size or colour heuristic.
export const MESSENGER_LIKE = "0cf9cfb7c2a609bde478b7b026e01cbc2daddc50ef6456804a8263d9313487cc";
export const PET_QUESTION = "😊 ¿Te refieres a una mascota robot inteligente como Eilik, EMO o Loona, o buscas un dispensador automático de alimento para tu mascota? Así puedo mostrarte los modelos disponibles con sus fotos y precios.";
export const PET_RULE = "En Messenger, tratar el 👍 como una reacción. Ante «mascota inteligente», conservar la consulta de precio y distinguir entre robot de compañía y dispensador antes de elegir un producto.";
export const PET_KEY = digest(["messenger-pet-v1", MESSENGER_LIKE, PET_RULE, PET_QUESTION]);
export const LIKE_KEY = digest(["messenger-ack-v1"]);
export function normalizeSticker(hash: string | null) {
  // Messenger's 100px Like, verified against the original, alongside the 72px version.
  return hash === "1be3618a7de6021b18265e96496c92cd5fb2b635abe39588a070c2f153031857" ? MESSENGER_LIKE : hash;
}

type Turn = { role: "user" | "assistant"; text: string; image?: boolean };
const like = /^(?:👍[\u{1F3FB}-\u{1F3FF}]?\uFE0F?\s*)+$/u;
const price = /^(?:(?:y |el |su |cual es el )?(?:precio|precios|costo|valor)|(?:a )?cuanto (?:cuesta|esta|sale|vale))(?: por favor)?$/;

export function isThumbsUp(text: string) {
  return like.test(text.trim());
}

export function ambiguousPet(text: string) {
  const normalized = normalizeProductQuery(text);
  if (!/\bmascotas? inteligentes?\b/.test(normalized)) return false;
  // A named model, another product, a negation or a service request wins.
  return normalized.replace(/\b(?:mascotas?|inteligentes?|hola|buenas|busco|quiero|quisiera|necesito|me|interesa|tienen|tendra|venden|informacion|de|sobre|por|la|el|las|una|un|precio|precios|cuanto|cuesta|vale|esta|cual|es|su|favor|porfa)\b/g, "").trim() === "";
}

// Only customer turns establish the topic. A price or address question may
// intervene, but never carry it past another product, image or a new request.
export function recentPetRequest<T extends Turn>(turns: T[]): T | null {
  for (const turn of turns.slice(-12).reverse()) {
    if (turn.role !== "user") continue;
    if (ambiguousPet(turn.text)) return turn;
    if (turn.image) return null;
    const text = normalizeProductQuery(turn.text);
    if (like.test(turn.text.trim()) || price.test(text) ||
        /^(?:(?:su|la|tu) )?(?:direccion|ubicacion|horario|donde estan|donde queda la tienda)$/.test(text)) continue;
    return null;
  }
  return null;
}

export type MessengerTurn = {
  message: string;
  recentMessages?: Turn[];
  productContextCode?: string | null;
  hasAttachments: boolean;
  attachmentCount?: number;
  imageMessageIds?: string[];
  imageDataUrl?: string;
  conversationId?: string;
};

export async function petDecision(
  input: MessengerTurn,
  enabled: () => Promise<boolean>,
  isLikeImage: () => Promise<boolean>,
) {
  const attachment = input.hasAttachments || Boolean(input.imageDataUrl);
  const reaction = isThumbsUp(input.message);
  const request = ambiguousPet(input.message);
  const followUp = price.test(normalizeProductQuery(input.message)) && !input.productContextCode;
  if (!attachment && !reaction && !request && !followUp) return null;
  if (attachment && (input.attachmentCount !== 1 || (input.imageMessageIds?.length ?? 0) > 1)) return null;
  const history = input.recentMessages ?? [];
  const prior = !input.productContextCode && recentPetRequest(history);
  if (!attachment && !reaction && !request && !prior) return null;
  if (attachment && !await isLikeImage()) return null;
  if (!await enabled()) return null;
  // Text batched with a sticker still goes through normal routing, including
  // human handoff, unless it is the approved clarification itself.
  if (attachment && input.message && !reaction && !request && !followUp) return "strip";
  if (request || prior) {
    const asked = history.some(turn => turn.role === "assistant" && turn.text === PET_QUESTION);
    if (asked && prior) return "remind";
    return "clarify";
  }
  if (followUp) return "strip";
  return "acknowledge";
}
