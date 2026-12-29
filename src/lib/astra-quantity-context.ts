import { words, type Evidence } from "./astra-policy";
import { offerQuantity } from "./astra-requests";
import { commercialWindowMs, windowMs } from "./astra-sales-context";
import type { Turn } from "./whatsapp-draft";

export type QuantityTarget = { id: string; code: string };

export function asksUnits(text: string) {
  const question = text.slice(text.lastIndexOf("¿") + 1);
  return /^cuantas (?:unidades|piezas) (?:deseas?|necesitas?|quieres?|(?:te|le) gustaria llevar)(?: para (?:calcular el total|envio))?$/.test(words(question));
}

// Store identity on the actual outgoing question, never a draft, price or stock.
export function quantityTarget(text: string, evidence: Evidence): QuantityTarget | undefined {
  const [item] = evidence.products;
  if (evidence.products.length !== 1 || !item?.id || !item.code || !asksUnits(text) ||
      evidence.bundle || evidence.sequence || evidence.comparison || evidence.resolution?.groups.some(g => g.unavailable)) return;
  return { id: item.id, code: item.code };
}

export function readQuantityTarget(value: unknown): QuantityTarget | undefined {
  if (value && typeof value === "object" && "id" in value && "code" in value &&
      typeof value.id === "string" && value.id && typeof value.code === "string" && value.code)
    return { id: value.id, code: value.code };
}

export function unitReply(raw: string) {
  if (raw.length > 64 || /[^\p{L}\p{M}\d\s.,!¡]/u.test(raw) || /\d[.,]\d/.test(raw)) return;
  return offerQuantity(words(raw).replace(/ porfa$/, ""));
}

// Only the immediately preceding, delivered question can turn a menu number
// into a quantity. Older messages have no structured target.
export function pendingUnits(turns: Turn[], history: number) {
  const [buyer] = turns;
  if (!history || !buyer || buyer.media || buyer.productContextCode || buyer.unverifiedAttachment) return;
  const quantity = unitReply(buyer.content);
  if (!quantity) return;
  for (const turn of turns.slice(1, history + 1)) {
    const age = +buyer.createdAt - +turn.createdAt;
    if (age < 0 || age >= commercialWindowMs || !turn.astraReply || turn.direction !== "OUTBOUND" ||
        !["accepted", "sent", "delivered", "read"].includes(turn.status ?? "")) return;
    const text = turn.content.trim();
    if (turn.outgoingPhoto && !text.includes("S/") && !asksUnits(text)) continue;
    if (!asksUnits(text)) return;
    const codes = [...text.matchAll(/\(([^()\n]{1,64})\)\s*(?:a |·\s*)?S\/\s*\d/g)].map(m => m[1]);
    const saved = turn.quantityFor;
    // Do not resurrect an old selection from the wording alone.
    if (!saved && age > windowMs) return;
    const code = saved?.code ?? codes[0];
    const ambiguous = codes.length > 1 || (saved && codes.length === 1 && codes[0] !== saved.code) ||
      /\b(?:agotado|alternativa|sin stock|pago|comprobante|cajon)\b/.test(words(text));
    return { quantity, code: ambiguous ? undefined : code, id: saved?.id,
      shipping: words(text).endsWith("para envio") };
  }
}
