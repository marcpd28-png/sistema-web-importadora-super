import type { Context } from "./astra-decision";
import { words, type Policy } from "./astra-policy";

const reset = /\b(?:otra cosa|otro producto|olvida|cambiando de tema|ya no quiero|nueva consulta)\b/;
const variant =
  /^(?:(?:el|la|es|es el|es la) )?(?:inalambric[oa]|(?:para |de )?(?:auto|coche|carro|vehiculo))(?: por favor)?$/;
const ports = /\bcargador(?:es)?\b.*?\b(\d{1,2}) *en *1\b/;
const model = /\b[a-z]{1,6}[-_]\d{2,6}[a-z]?\b/gi;

// Only resolve a direct answer to a question about the last product.
// Earlier prices and shopping links are never copied into a new query.
export function continueInquiry(ctx: Context, p: Policy): Context {
  if (!p.history || ctx.productContextCode || ctx.publications?.length) return ctx;
  const text = words(ctx.message);
  if (!text || reset.test(text) || p.rules.some((r) => (" " + text + " ").includes(" " + words(r.phrase) + " ")))
    return ctx;
  const turns = ctx.recentMessages.slice(-p.history);
  const last = turns.at(-1);
  if (!last || last.role !== "assistant" || ctx.pending?.length) return ctx;
  const question = words(last.text);
  const previous: string[] = [];
  for (const t of turns.slice(0, -1).reverse()) {
    if (t.role !== "user" || reset.test(words(t.text))) break;
    previous.unshift(t.text);
  }
  const request = previous.join(" ");
  const prior = words(request);
  const bulk = /\b(?:(?:x|al|por) mayor|mayorista)\b/.test(prior + " " + question);
  const suffix = bulk ? " por mayor" : "";
  if (variant.test(text) && /\binalambrico\b/.test(question) && /\b(?:auto|coche|carro)\b/.test(question)) {
    const count = ports.exec(prior)?.[1] ?? ports.exec(question)?.[1];
    if (count && !/\b(?:otro|tambien|ademas)\b/.test(prior))
      return {
        ...ctx,
        message:
          "Precio del cargador " +
          count +
          " en 1 " +
          (text.includes("inalambric") ? "inalámbrico" : "para auto") +
          suffix,
      };
  }
  const ids = [...new Set((request.match(model) ?? []).map((t) => t.toUpperCase()))];
  if (
    ids.length === 1 &&
    /^(?:y |son |quiero |serian |para |si llevo |y si llevo )?\d{1,4}(?: unidades?| piezas?)?$/.test(text) &&
    /\b(?:cantidad|cuantas|unidades|por mayor)\b/.test(question)
  )
    return { ...ctx, message: "Precio de " + text.match(/\d+/)![0] + " unidades de " + ids[0] + suffix };
  return ctx;
}

export function explicitModel(raw: string) {
  const code =
    /^(?:(?:es|es el|es la|el|la|el modelo|modelo|codigo|código|la etiqueta dice|el modelo que figura en la etiqueta es|dice|marca|es el modelo|en la etiqueta dice|precio de|precio del|precio)\s+){0,3}([a-z]{1,6}[-_]\d{2,6}[a-z]?)[.?! ]*$/i.exec(
      raw.trim(),
    );
  return code?.[1].toUpperCase();
}
