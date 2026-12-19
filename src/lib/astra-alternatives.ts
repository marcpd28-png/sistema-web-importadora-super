import { validCustomer } from "./astra-conversation";
import { catalogFamilyKey } from "./catalog-product-family";
import { colors, gallerySelection, normalizeModel } from "./astra-gallery-filter";
import { normalizeRequest, protectedInquiry, windowMs } from "./astra-sales-context";
import { shoppingSearch, withinBudget } from "./astra-shopping";
import { words, type Policy, type ShoppingMemory } from "./astra-policy";
import { publicLabel } from "./astra-product-quote";
import { packageTerms } from "./astra-package";
import { getStorefrontCategorySlug, STOREFRONT_CATEGORIES, variantGroupKey } from "./storefront-taxonomy";
import type { CatalogIdentity as Row } from "./catalog-query";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";
import type { Turn } from "./whatsapp-draft";

type Mode = "more" | "cheaper" | "color" | "describe" | "select" | "list";
export type Alternatives = {
  mode: Mode;
  category?: string;
  related?: boolean;
  ceiling?: number;
  minimum?: number;
  sizes?: number[];
  packageInquiry?: boolean;
  requested?: number;
};

const noCode =
  /^no (?:tengo|se|conozco|recuerdo|cuento con) (?:el |los |su |sus |ningun )?(?:codigos?|modelos?)(?: del producto)?$/;
function request(raw: string): { mode: Mode; index?: number; color?: string } | undefined {
  const q = normalizeRequest(raw)
    .replace(/^(?:y |pero )/, "")
    .replace(/ (?:sin (?:fotos?|imagenes)|solo texto)$/, "");
  if (noCode.test(q)) return { mode: "describe" };
  const ordinal =
    /^(?:(?:quiero|me interesa|muestrame) )?(?:el |la )?(primer[oa]|segund[oa]|tercer[oa]|cuart[oa]|quint[oa])(?: modelo| opcion)?$/.exec(
      q,
    );
  if (ordinal)
    return {
      mode: "select",
      index: ["primer", "segund", "tercer", "cuart", "quint"].indexOf(ordinal[1].slice(0, -1)),
    };
  const s = q
    .replace(
      /^(?:que |cuales )?(?:(?:me )?(?:puedes? |pueden |podrias? )?(?:tienes?|tienen|tendran?|tendras|hay|manejan|venden|muestrame|muestra|muestras|muestran|mostrar|mostrarme|ver|pasame|enviame|mandame|quiero|quisiera|busco|deseo) )?(?:ver )?(?:fotos? de )?(?:algo |unas? |unos? |alguna? |algun )?/,
      "",
    )
    .replace(/ (?:tienen|hay|tienes|disponibles?|con fotos?)$/, "");
  if (
    /^(?:(?:otros?|otras?|mas) )?(?:(?:modelos?|opciones|alternativas?|productos?) )?(?:mas )?(?:economic[oa]s?|barat[oa]s?|comodos?|de menor precio)$/.test(
      s,
    )
  )
    return { mode: "cheaper" };
  if (/^(?:en |de )?(?:que |cuales |otros? |mas )?color(?:es)?$/.test(s)) return { mode: "color" };
  const color = normalizeModel(s.replace(/^(?:en |de )?(?:color )?/, ""));
  if (color && colors.exec(color)?.[0] === color) return { mode: "color", color };
  if (
    /^(?:(?:otros?|otras?|mas)(?: (?:modelos?|opciones|opcion|alternativas?|disenos?|similares?|variedad|tipos?|productos?))?|alternativas?|modelos? (?:mas|diferentes?)|algo mas)$/.test(
      s,
    )
  )
    return { mode: "more" };
}

// The first Messenger attachment carries the whole quote. Web may store the
// same offer as a text followed by image-only rows, or legacy product cards.
function codesIn(t: Turn, byCode: Map<string, Row>) {
  // Never shift ordinals if an item has disappeared from today's catalog.
  if (t.webCodes?.length) return t.webCodes;
  if (t.outgoingPhoto && byCode.has(t.content)) return [t.content];
  const codes: string[] = [];
  for (const line of t.content.split("\n")) {
    if (!/\bs\s*\/\s*\d/i.test(line)) continue;
    const beforePrice = line.split(/\bs\s*\//i)[0];
    const candidates = [...beforePrice.matchAll(/\(([^()\n]{1,64})\)/g)].map((m) => m[1]).reverse();
    candidates.push(...beforePrice.split(/\s+/).filter((t) => /\d/.test(t)));
    const code = candidates.flatMap((c) => [c, "(" + c + ")"]).find((c) => byCode.has(c));
    codes.push(code ?? "");
  }
  return codes;
}
const sellable = (r: Row) =>
  r.isVisible &&
  r.stockUnits > 0 &&
  Number(r.unitPrice) > 1 &&
  !/https?:|www\.|[@\r\n<>]/i.test(r.name + r.code);
const shade = (r: Row) => colors.exec(normalizeModel(r.name + " " + r.code))?.[0];
const fan = /^(?:ventilador(?:es)? techo|techo ventilador(?:es)?)$/;
const shelf = (r: Row) => getStorefrontCategorySlug(r);
function productType(row: Row) {
  const name = normalizeModel(row.name.replace(/^\s*\([^)]*\)/, "")).split(/\b(?:para|compatible con)\b/)[0];
  if (/\bventilador\b/.test(name) && /\btecho\b/.test(name)) return "ventilador techo";
  if (/\bfoco\b/.test(name) && /\bventilador\b/.test(name)) return "foco ventilador";
  const family = catalogFamilyKey(name, "name");
  if (!family || family === "accessory") return;
  return name.split(" ").find((t) => catalogFamilyKey(t) === family);
}

const listRequest =
  /^(?:(?:quiero|precio de|me interesan) )?(?:los |las |esos |esas )?(2|3|dos|tres|todos|todas) (?:modelos|opciones|productos)$/;

// Only resolve a list that Astra actually offered. The earlier question is
// needed to distinguish a unit price from a quotation for a complete box.
async function offeredList(previous: Turn[], count: string, policy: Policy, load: () => Promise<Row[]>) {
  let offset = 0;
  while (
    previous[offset]?.astraReply &&
    previous[offset]?.outgoingPhoto &&
    !/\bs\s*\/\s*\d/i.test(previous[offset].content)
  )
    offset++;
  const reply = previous[offset],
    question = previous[offset + 1];
  if (
    reply?.astraReply &&
    /^(?:Encontré varias opciones|Te mostré tres opciones)\./.test(reply.content) &&
    question &&
    validCustomer(question) &&
    listRequest.test(normalizeRequest(question.content))
  )
    offset += 2;
  const prompt = previous[offset];
  if (!prompt?.astraReply || prompt.direction !== "OUTBOUND") return;
  const match = /^¿Qué modelo deseas consultar entre ([-\w().]+(?:, [-\w().]+){1,2})\?$/.exec(prompt.content);
  if (!match) return;
  const codes = match[1].split(", ");
  if (codes.length > policy.products || new Set(codes).size !== codes.length) return;
  const prior = previous.slice(offset + 1);
  const boundary = prior.findIndex((t) => !validCustomer(t));
  const original = boundary === -1 ? prior : prior.slice(0, boundary);
  if (!original.length || original.some((t) => t.media || protectedInquiry(t.content))) return;
  const raw = normalizeRequest(
    original
      .reverse()
      .map((t) => t.content)
      .join(" "),
  );
  const box = /\b(?:x|por|en|la) (?:caja|cajon)(?: completa)?$/;
  const query = raw
    .replace(box, "")
    .replace(/\b(?:precio|precios|casero|casera|quiero|de|del|la|el|busco)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!query || !catalogFamilyKey(query) || /\b(?:y|o|envio|unidades|mayor|descuento)\b/.test(query)) return;
  const selected = gallerySelection(query, await load());
  if (selected.query !== query) return;
  const items = codes.flatMap((code) => selected.rows.filter((r) => r.code === code && sellable(r)));
  if (items.length !== codes.length) return;
  const requested = /^(?:2|dos)$/.test(count) ? 2 : /^(?:3|tres)$/.test(count) ? 3 : items.length;
  if (requested > items.length) return;
  const detail: Alternatives = { mode: "list", requested, packageInquiry: box.test(raw) };
  return { detail, items, shopping: { query } };
}

export async function findAlternatives(turns: Turn[], batch: Turn[], p: Policy, load: () => Promise<Row[]>) {
  if (!p.history || !batch.length || batch.some((t) => t.media)) return;
  const raw = batch.map((t) => t.content).join(" ");
  const list = listRequest.exec(normalizeRequest(raw));
  if (list) {
    const previous: Turn[] = [];
    for (const t of turns.slice(batch.length, Math.min(13, 2 * p.history + 1))) {
      if (
        t.status === "failed" ||
        t.status === "deleted" ||
        t.media ||
        +turns[0].createdAt - +t.createdAt > 2 * windowMs
      )
        break;
      previous.push(t);
    }
    return offeredList(previous, list[1], p, load);
  }
  let intent = request(raw);
  let start = batch.length;
  // Consecutive short messages can contain both a product and a follow-up.
  if (!intent && batch.length === 2 && request(batch[1].content) && !request(batch[0].content)) {
    intent = request(batch[1].content);
    start = 1;
  }
  if (!intent) return;
  const prior = turns.slice(start, Math.min(13, 2 * p.history + 1));
  const offers: Turn[] = [];
  let subject: Turn | undefined;
  let memory: ShoppingMemory | undefined;
  let answered = false;
  for (const t of prior) {
    if (
      t.media ||
      t.status === "failed" ||
      t.status === "deleted" ||
      +turns[0].createdAt - +t.createdAt > 2 * windowMs
    )
      break;
    if (t.direction === "OUTBOUND") {
      if (!(t.astraReply || (t.senderType === "BOT" && t.id.startsWith("shop:")))) break;
      offers.push(t);
      answered = true;
      continue;
    }
    if (
      !validCustomer(t) ||
      protectedInquiry(t.content) ||
      /\b(?:olvida|otra cosa|otro producto|cambiando de tema|nueva consulta|ya no quiero)\b/.test(
        words(t.content),
      )
    )
      break;
    if (!answered && start === batch.length) break;
    if (t.shopping?.query) {
      memory = t.shopping;
      subject = t;
      break;
    }
    if (!request(t.content)) {
      subject = t;
      break;
    }
    answered = false;
  }
  if (
    !subject ||
    (start !== batch.length &&
      /\b(?:y|tambien|ademas|envio|delivery|garantia|mayor|docena|unidades|horario|direccion)\b/.test(
        words(subject.content),
      ))
  )
    return;
  const rows = await load();
  const byCode = new Map(rows.map((r) => [r.code, r]));
  const quoted = offers.flatMap((t) => codesIn(t, byCode)).filter((c) => byCode.has(c));
  // Image rows are newest first, but the numbered order is the text/card order.
  const listing = offers.find((t) => t.webCodes?.length || /s\s*\/\s*\d/i.test(t.content));
  const last = listing ? codesIn(listing, byCode) : [];
  const contextCode = turns[0].productContextCode ?? subject.productContextCode;
  if (contextCode && quoted.length && !quoted.includes(contextCode)) return;
  const shown = new Set([...(memory?.shown ?? []), ...quoted, ...(contextCode ? [contextCode] : [])]);
  const basis = [...shown].flatMap((c) => byCode.get(c) ?? []);
  const search = shoppingSearch(subject.content, [], rows);
  const source = memory ?? search?.memory;
  if (!source && !contextCode && !last.length) return;
  let base = source ?? { query: contextCode ?? last[0] };
  const sku = basis.find(
    (r) =>
      words(base.query) === words(r.code) ||
      (contextCode === r.code && !memory) ||
      (words(subject.content).endsWith(" " + words(r.code)) && !catalogFamilyKey(base.query)),
  );
  if (sku) base = { ...base, query: productType(sku) ?? words(sku.code) };
  if (
    turns[0].contextCategorySlug &&
    basis.length &&
    !basis.some((r) => shelf(r) === turns[0].contextCategorySlug)
  )
    return;
  const color = intent.mode === "color" ? intent.color : base.color;
  const query = [
    base.query,
    base.use && (/\bventilador(?:es)?\b/.test(base.query) || ["carro", "industrial"].includes(base.use))
      ? base.use
      : "",
    color,
  ]
    .filter(Boolean)
    .join(" ");
  const detail: Alternatives = { mode: intent.mode };
  if (base.max !== undefined) detail.ceiling = base.max;
  if (base.min !== undefined) detail.minimum = base.min;
  const tv = /^(?:tv|televisor(?:es)?) (\d{2})(?: (\d{2}))? pulgadas$/.exec(query);
  if (tv) detail.sizes = tv.slice(1).filter(Boolean).map(Number);
  const selection = gallerySelection(tv ? "televisor" : query, rows);
  let matches = selection.query === (tv ? "televisor" : query) ? selection.rows.filter(sellable) : [];
  if (sku) matches = matches.filter((r) => shelf(r) === shelf(sku));
  if (detail.sizes) matches = matches.filter((r) => detail.sizes!.includes(inches(r.name)));
  const same = matches.filter((r) => shown.has(r.code));
  const anchors = last.flatMap((c) => byCode.get(c) ?? []).filter((r) => same.includes(r));
  if (intent.mode === "select") {
    const pick = byCode.get(last[intent.index!]);
    if (!pick || !sellable(pick)) return;
    if (!same.includes(pick) && !listing?.webCodes?.includes(pick.code)) {
      if (
        !fan.test(base.query) ||
        !same.some((r) => /\bfoco\b/.test(words(r.name))) ||
        !gallerySelection("foco ventilador", rows).rows.includes(pick)
      )
        return;
      detail.related = true;
    }
    matches = [pick];
  } else {
    if (intent.mode === "cheaper") {
      const refs = anchors.length ? anchors : same;
      const prices = refs.map((r) => Number(r.unitPrice)).filter((v) => v > 1);
      const previous = listing?.content.matchAll(/\bs\s*\/\s*(\d+(?:[.,]\d{1,2})?)(?![\d.,]\d)/gi);
      if (prices.length && previous) for (const m of previous) prices.push(Number(m[1].replace(",", ".")));
      if (prices.length)
        detail.ceiling = Math.min(
          detail.ceiling ?? Infinity,
          (Math.round(Math.min(...prices) * 100) - 1) / 100,
        );
      else if (base.max === undefined) return;
    }
    const models = new Set(basis.map(variantGroupKey));
    const seenColors = new Set(basis.map(shade).filter(Boolean));
    if (intent.mode === "color") {
      // A different model in the requested colour isn't a colour variant.
      matches = rows.filter(
        (r) =>
          sellable(r) &&
          models.has(variantGroupKey(r)) &&
          !!shade(r) &&
          (color ? shade(r) === color : !seenColors.has(shade(r))),
      );
    } else {
      matches = matches.filter((r) => !models.has(variantGroupKey(r)));
      if (
        !matches.length &&
        fan.test(base.query) &&
        !base.use &&
        !color &&
        same.some((r) => /\bfoco\b/.test(words(r.name)))
      ) {
        matches = gallerySelection("foco ventilador", rows).rows.filter(
          (r) =>
            sellable(r) &&
            !shown.has(r.code) &&
            !/\b(?:pared|mesa|pedestal|portatil|laptop)\b/.test(words(r.name)),
        );
        detail.related = true;
      }
    }
    matches = matches.filter((r) => !shown.has(r.code));
  }
  const categories = new Set((same.length ? same : matches).map(shelf));
  if (categories.size === 1) detail.category = [...categories][0];
  if (
    !matches.length &&
    !same.length &&
    !detail.sizes &&
    !(basis.length && (intent.mode === "color" || contextCode))
  )
    return;
  const groups = new Set<string>();
  const items = matches
    .filter((r) => withinBudget(Number(r.unitPrice), { query, max: detail.ceiling, min: detail.minimum }))
    .sort((a, b) => Number(a.unitPrice) - Number(b.unitPrice) || a.code.localeCompare(b.code))
    .filter((r) => {
      const group = variantGroupKey(r);
      if (intent!.mode !== "color" && groups.has(group)) return false;
      groups.add(group);
      return true;
    })
    .slice(0, p.products);
  const shopping: ShoppingMemory = { ...base, shown: [...shown].slice(-48) };
  if (detail.ceiling !== undefined) shopping.max = detail.ceiling;
  if (color) shopping.color = color;
  else delete shopping.color;
  return { detail, items, shopping };
}
function inches(name: string) {
  return Number(/\b(\d{2})\s*(?:inch|["″]|pulgadas?|\b)/i.exec(name.replace(/^\s*\([^)]*\)/, ""))?.[1]);
}

export function alternativesText(detail: Alternatives, cards: Card[], p: Policy) {
  if (
    cards.some(
      (c) =>
        (detail.ceiling !== undefined && c.unitPriceValue > detail.ceiling) ||
        (detail.minimum !== undefined && c.unitPriceValue < detail.minimum) ||
        (detail.sizes && !detail.sizes.includes(inches(c.name))),
    )
  )
    return;
  const category = STOREFRONT_CATEGORIES.find(([slug]) => slug === detail.category);
  const out: string[] = [];
  const chooseTwo = detail.mode === "list" && detail.requested === 2 && cards.length === 3;
  if (chooseTwo) out.push("Te mostré tres opciones. Te dejo los precios para que elijas dos.");
  if (detail.mode === "describe") out.push("Podemos buscarlo por sus características.");
  if (detail.related && cards.length && detail.mode === "select")
    out.push("La ficha de este foco ventilador no confirma el montaje en techo.");
  else if (detail.related && cards.length)
    out.push(
      "Encontré otros focos ventiladores. No tengo confirmación de que se puedan instalar en el techo.",
    );
  else if (!cards.length) {
    if (detail.sizes)
      out.push(
        "No encuentro otra TV de " + detail.sizes.join(" o ") + " pulgadas dentro de ese presupuesto.",
      );
    else if (detail.mode === "color") out.push("No tengo otro color confirmado para ese modelo.");
    else if (detail.mode === "cheaper")
      out.push("No encuentro una opción más económica con esas características.");
    else out.push("No tengo más modelos confirmados con esas características.");
  }
  for (const c of cards)
    out.push(
      publicLabel(c) +
        " a " +
        c.unitPrice +
        " por unidad. " +
        (c.stockUnits === 1 ? "Queda 1 unidad." : "Hay " + c.stockUnits + " disponibles.") +
        (detail.packageInquiry ? packageTerms(c) || " Sin precio por caja confirmado." : "") +
        (c.artwork?.conflict
          ? " Ver ficha https://tiendavirtualsuper.com/?q=" + encodeURIComponent(c.code)
          : ""),
    );
  if (p.catalog !== "advisor" && category && (detail.related || !cards.length))
    out.push(
      "Ver " + category[1].toLowerCase() + " en https://tiendavirtualsuper.com/?category=" + category[0],
    );
  if (chooseTwo) out.push("¿Cuáles dos te interesan?");
  else if (detail.related) out.push("¿Qué tipo de conexión tienes en el techo?");
  else if (detail.sizes && !cards.length) out.push("¿Prefieres mantener el tamaño o ajustar el presupuesto?");
  else if (!cards.length) out.push("¿Qué característica es indispensable para ti?");
  else out.push(cards.length === 1 ? "¿Te interesa esta opción?" : "¿Cuál te interesa?");
  const text = out.join("\n");
  if (text.length <= 950) return text;
}
