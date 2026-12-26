import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getMessageCenterSession } from "@/lib/auth";
import { identities, currentOptions } from "@/lib/astra-catalog-retrieval";
import { matchesProductQuery, productQueryTerms } from "@/lib/catalog-query";
import { isAdultAssistantProduct } from "@/lib/shop-assistant";
import { orderUnitPrice, webMoney } from "@/lib/web-order";
import { verifiedDetails } from "@/lib/astra-question";
import { shippingTerms, cartonReply } from "@/lib/astra-commerce";
import { interpretWebIntent, correctedWebMessage, suggestedSearch } from "@/lib/web-assistant-intent";
import { liveSuperBotModel } from "@/lib/super-bot-model";
import { AssistantWorkspace } from "@/components/catalog/assistant-workspace";

export function canTestAstra(user: Awaited<ReturnType<typeof getMessageCenterSession>>) {
  return process.env.ASTRA_PREVIEW_ENABLED !== "0" && user?.role === "ADMIN" && !!user.userId && !user.requirePasswordChange &&
    createHash("sha256").update(user.userId).digest("hex") === "6b8d1c68b22a632a72cd7b343d37465eebf67b55f1b6410078862850d77d1f4a";
}

async function check() {
  if (!canTestAstra(await getMessageCenterSession())) notFound();
}

const sku = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,35}$/;
let nextCall = 0;
async function ask(raw: string, previous: string[], consent: boolean) {
  "use server";
  await check();
  if ((await headers()).get("origin") !== "https://tiendavirtualsuper.com") notFound();
  let ai = false;
  const done = (text: string, codes: string[] = [], photo?: { src: string; code: string; title: string }) => ({ text, codes, ai, photo });
  const valid = z.tuple([z.string().trim().min(1).max(160), z.array(z.string().regex(sku)).max(5), z.boolean()]);
  if (!valid.safeParse([raw, previous, consent]).success) return done("Escribe una consulta breve.");
  const message = correctedWebMessage(raw.trim());
  const s = message.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/@|https?:|(?:\d[\s-]*){7}|\b(dni|telefono|direccion|clave|tarjeta|pagar|pago|pedido|reserva|comprar|carrito|yape)\b/.test(s))
    return done("Solo consultas de catálogo. Evita datos personales y de pago.", previous);
  if (/\b(envios?|delivery|despacho)\b/.test(s)) return done(shippingTerms, previous);
  if (/\b(cajon|cajas?)\b/.test(s)) return done(cartonReply, previous);
  if (/^(hola|buenas|buenos dias)[!. ]*$/.test(s)) return done("¡Hola! ¿Qué producto buscas?", previous);
  const rows = (await identities()).filter(p => p.isVisible && p.stockUnits > 0 && Number(p.unitPrice) > 1 && sku.test(p.code) && !isAdultAssistantProduct(p));
  const byCode = (code: string) => rows.find(p => p.code.toUpperCase() === code.toUpperCase());
  const prior = previous.flatMap(c => byCode(c) ?? []);
  const code = byCode(message)?.code ?? s.match(/\b[a-z]{1,8}-?\d{2,}[a-z0-9-]*\b/i)?.[0];
  const ord = s.match(/\b(primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa])\b/)?.[0];
  let pos = ord ? ["pri","seg","ter","cua","qui"].indexOf(ord.slice(0,3)) + 1 : 0;
  const compare = /\b(compara\w*|diferencias?)\b/.test(s);
  let cheap = /mas (barat|economic)/.test(s) && previous.length > 0;
  const amount = s.replace(/\b(dos|tres|cuatro|cinco)\b/g, k => String(["","","dos","tres","cuatro","cinco"].indexOf(k))).match(/(?:^|\s)(\d+)\s*(?:unidad(?:es)?|unds?|uds?|piezas?|$)/);
  const follow = previous.length === 1 && /^(?:y )?(?:por |para |quiero |dame )?(?:\d+|dos|tres|cuatro|cinco)(?:\s*(?:unidad(?:es)?|unds?|uds?|piezas?))?[?.! ]*$|^(?:stock|precio|detalles|caracteristicas|ficha|especificaciones|fotos?|imagen|ver foto|ver ficha)[?.! ]*$/.test(s);
  let query = s;
  if (consent && !code && !pos && !follow && !compare && !cheap) {
    if (process.env.ASTRA_PREVIEW_AI === "0" || process.env.SUPER_BOT_LIVE_AI_ENABLED !== "true" ||
      !process.env.OPENAI_API_KEY?.trim() || liveSuperBotModel() !== "gpt-6.3-astra")
      return done("IA no disponible con esta configuración. Desmarca la opción para consultar el catálogo.", previous);
    if (Date.now() < nextCall) return done("Espera unos segundos antes de consultar la IA.", previous);
    nextCall = Date.now() + 6500;
    const options = prior.map(({code, name}) => ({code, name: name.slice(0,100)}));
    const intent = await interpretWebIntent({message, options, selected: previous.length === 1 ? previous[0] : null, history: [], retry: false},
      async (url, init) => fetch(url, {...init, body: JSON.stringify({...JSON.parse(String(init?.body)), service_tier: "default"}), redirect: "error"}));
    if (!intent) return done("La IA no devolvió una interpretación válida. Puedes consultar sin IA.", previous);
    ai = true;
    if (intent.confidence >= 0.9 && intent.kind === "reference") pos = intent.position ?? 0;
    if (intent.confidence >= 0.9 && intent.kind === "cheaper") cheap = true;
    const suggested = suggestedSearch(message, intent);
    if (suggested?.close) query = suggested.query;
  }
  const reuse = !code && (pos > 0 || follow || compare || cheap);
  if (reuse && (!prior.length || prior.length !== previous.length || pos > prior.length)) return done("Busca nuevamente el producto por nombre o código.");
  const selected = code ? byCode(code) : pos ? prior[pos-1] : undefined;
  const candidates = selected ? [selected] : code ? [] : reuse ? prior : productQueryTerms(query).length ? rows.filter(p => matchesProductQuery(p, query)).slice(0,5) : [];
  const cards = (await currentOptions(candidates)).filter(p => !p.artwork?.conflict && !isAdultAssistantProduct(p) && p.stockUnits > 0 && p.unitPriceValue > 1 && /^(?:S\/\.?|PEN)\s/.test(p.unitPrice));
  if (!cards.length) return done("No encontré una opción disponible con precio confirmado. Prueba otro nombre o código.", previous);
  if (cheap) cards.sort((a,b) => a.unitPriceValue - b.unitPriceValue);
  if (cards.length > 1) return done((cheap ? "De menor a mayor entre estas opciones:\n" : "") + cards.map((p,i) => (i+1) + ". " + p.name + " · " + p.code + " · " + p.unitPrice).join("\n") + "\nDime el código o la posición.", cards.map(p => p.code));
  const p = cards[0];
  const codes = [p.code];
  // Only the server can select a catalog photo, after refreshing the exact SKU.
  const src = p.catalogPhotos?.[0];
  const units = amount && !byCode(message) && (follow || !!pos || !!code || /\b(?:por|unidad(?:es)?|unds?|uds?|piezas?)\b/.test(s));
  const quote = units || /\b(stock|disponibilidad|cuantos quedan|cotiza\w*|total)\b/.test(s);
  if (src && !quote) return done("", codes, { src, code: p.code, title: p.name });
  const qty = units && amount ? Number(amount[1]) : 1;
  if (qty < 1 || qty > 99 || /\d[.,]\d|[-+]\d+\s+unid/.test(s)) return done("Indica de 1 a 99 unidades enteras.", codes);
  if (qty > p.stockUnits) return done(p.code + " · Solo hay " + p.stockUnits + " unidades disponibles.", codes);
  const price = orderUnitPrice({mode:"unit", quantity:qty, unitPrice:p.unitPriceValue, wholesalePrice:p.wholesalePriceValue, wholesaleMinQty:p.wholesaleMinQty, boxPrice:null});
  const details = /detalles|caracteristicas|ficha|especificaciones/.test(s) ? verifiedDetails(p).slice(0,5) : [];
  return done([p.name + " · " + p.code, "Stock: " + p.stockUnits, qty + " × " + webMoney(Math.round(price*100),"S/") + " = " + webMoney(Math.round(price*100)*qty,"S/") + " sin envío", ...details].join("\n"), codes);
}

export default async function AstraWeb() {
  await check();
  return <AssistantWorkspace previewAction={ask}/>;
}
