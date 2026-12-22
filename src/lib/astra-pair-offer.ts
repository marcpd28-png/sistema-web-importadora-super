import { selected } from "./astra-options";
import type { Turn } from "./whatsapp-draft";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";
import type { Policy } from "./astra-policy";
import { offerQuantity } from "./astra-requests";
import { normalizeRequest, plainCustomer, windowMs } from "./astra-sales-context";
import { priceForQuantity } from "./astra-question";
import { formatCurrency } from "./utils";
import { choiceQuestion } from "./astra-brief-offer";
import { getPublicProductName } from "./product-name";

export type PairOffer = { codes: string[]; each?: number; confirmOne?: boolean; fulfillment?: "shipping" | "pickup" };
const howMany = "¿Cuántas unidades quieres de cada modelo?";
const confirmOne = "¿Confirmas una unidad de cada modelo?";
const delivery = "¿Prefieres envío o recojo para los dos productos?";
const both = /^(?:(?:me gustan|me interesan|quiero|deseo|dame|quisiera) )?(?:los|las) (?:dos|2)(?: modelos| productos)?$/;
const each = /^(?:(?:me gustan|me interesan|quiero|deseo|dame|quisiera) )?(?:(?:los|las) (?:dos|2) )?([a-z]+|[1-9]\d{0,2})(?: unidades| unidad)? de cada(?: (?:uno|una|modelo|producto))?$/;

// Only read item lines in consecutive Astra offers. A customer can send a
// photo between two quotes, but a human answer or a topic change ends the pair.
export function pairReply(q: string, raw: string, turns: Turn[], count: number, history: number): PairOffer | undefined {
  if (!q || count < 1 || /[-−+%$@/]|\d[.,]\d/.test(raw)) return;
  const previous = turns.slice(count, history + 1);
  const recent = (t: Turn) => t.status !== "failed" && t.status !== "deleted" &&
    turns[0].createdAt.getTime() - t.createdAt.getTime() <= windowMs;
  const trusted = (t: Turn) => t.astraReply && t.direction === "OUTBOUND" && recent(t);
  const first = previous[0];
  if (!first || !trusted(first)) return;
  const last = first.content.trim();
  if (last.endsWith(delivery)) {
    const mode = /^(?:con |para |prefiero )?(envio|delivery|recojo(?: en tienda)?)$/.exec(q);
    const items = [...last.matchAll(/\(([A-Z0-9_-]{2,64})\) · ([1-9]\d{0,2}) unidad(?:es)? a S\/ [\d.,]+ c\/u\.$/gm)];
    if (!mode || items.length !== 2 || items[0][2] !== items[1][2] || items[0][1] === items[1][1]) return;
    return { codes: items.map(m => m[1]), each: Number(items[0][2]),
      fulfillment: mode[1].startsWith("recojo") ? "pickup" : "shipping" };
  }
  // A separate "1" can mean the first option or one of each. Do not
  // total either order until the buyer resolves the ambiguity.
  const partial = count === 2 && both.test(normalizeRequest(plainCustomer(turns[1]))) &&
    /^(?:1|uno|una|1 unidad|una unidad)$/.test(normalizeRequest(plainCustomer(turns[0])));
  const request = each.exec(q);
  const confirmed = last.endsWith(confirmOne) && /^(?:si|si por favor|correcto|asi es|de cada (?:uno|una|modelo|producto))$/.test(q);
  const quantity = confirmed ? 1 : last.endsWith(howMany) ? offerQuantity(request?.[1] ?? q) :
    request ? offerQuantity(request[1]) : undefined;
  if (!quantity && !partial && !both.test(q)) return;
  const codes: string[] = [];
  for (const [index, t] of previous.entries()) {
    if (!recent(t)) return;
    if (t.direction === "INBOUND" && t.senderType === "CUSTOMER" && t.media?.kind === "image" &&
        !plainCustomer(t) && codes.length === 1) continue;
    if (!trusted(t)) return;
    const text = t.content.trim();
    if (t.outgoingPhoto && !text.includes("S/")) continue;
    const lines = [...text.matchAll(/\(([A-Z0-9_-]{2,64})\) a S\/ [\d.,]+(?: por unidad)?\.$/gm)];
    if (!lines.length || lines.length !== (text.match(/ a S\//g) ?? []).length) return;
    if (lines.length === 2 && !codes.length && (text.endsWith(choiceQuestion) || text.endsWith(howMany) || text.endsWith(confirmOne)))
      codes.push(lines[0][1], lines[1][1]);
    else if (lines.length === 1 && /(?:¿Cuántas unidades te gustaría llevar|¿Te sirve este modelo|¿Es este el modelo que buscas|¿En el video vuelve solo a su estación o se carga sobre una patineta)\?$/.test(text))
      codes.unshift(lines[0][1]);
    else return;
    if (codes.length === 2) {
      // A third consecutive photo quote makes "both" ambiguous.
      if (lines.length === 1) {
        const older = previous[index + 1], answer = previous[index + 2];
        if (older && recent(older) && older.media?.kind === "image" && !plainCustomer(older) &&
            answer && trusted(answer) && answer.content.includes(") a S/")) return;
      }
      return codes[0] === codes[1] ? undefined : { codes, each: quantity, confirmOne: partial };
    }
  }
}

export function pairText(pair: PairOffer, cards: Card[], policy: Policy) {
  if (!policy.interpretNames || policy.products < 2 || cards.length !== 2 || pair.codes.length !== 2 ||
      pair.codes[0] === pair.codes[1] || cards.some((c, i) => c.code !== pair.codes[i] ||
        !/^[A-Z0-9_-]{2,64}$/.test(c.code) || !c.unitPrice.startsWith("S/ ") || c.artwork?.conflict)) return;
  const label = (c: Card) => getPublicProductName(c.name).slice(0, 65).trim() + " (" + c.code + ")";
  const n = pair.each;
  if (n === undefined && !pair.fulfillment)
    return cards.map(c => label(c) + " a " + c.unitPrice + ".").join("\n") + "\n" + (pair.confirmOne ? confirmOne : howMany);
  if (!n || !Number.isInteger(n) || n < 1 || n > 999) return;
  const limit = Math.min(...cards.map(c => c.stockUnits));
  if (limit < n) return cards.map(c => label(c) + " a " + c.unitPrice + ".").join("\n") +
    "\nPuedo cotizar hasta " + limit + (limit === 1 ? " unidad" : " unidades") + " de cada uno.\n" + howMany;
  // Never pool quantities across different SKUs to reach the wholesale tier.
  const prices = cards.map(c => priceForQuantity(c, n));
  const lines = cards.map((c, i) => label(c) + " · " + n + (n === 1 ? " unidad" : " unidades") +
    " a " + prices[i].unit + " c/u.");
  lines.push((pair.fulfillment === "shipping" ? "Subtotal " : "Total ") +
    formatCurrency((prices[0].cents + prices[1].cents) / 100, "S/") + ".");
  if (!pair.fulfillment) lines.push(delivery);
  else {
    lines.push(pair.fulfillment === "shipping" ? policy.shipping || "Envío por cotizar. ¿En qué distrito o ciudad los recibirías?"
      : (policy.location ? policy.location + "\n" : "") + "¿Qué día te gustaría recogerlos?");
    if (!selected(policy,"pair") && policy.catalog !== "advisor" && cards.every(c => c.imageUrl && c.slug && /^[a-z0-9][a-z0-9-]{0,119}$/.test(c.slug)))
      lines.push("Agrega cada producto al carrito.", ...cards.map(c => "https://tiendavirtualsuper.com/producto/" + c.slug));
  }
  return lines.join("\n");
}
