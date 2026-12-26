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
import { runPrivateAgent, confidential, type Item } from "./engine";
import { inactiveCodes } from "@/lib/astra-eligibility";
import { isBlockedPublicProductCode } from "@/lib/public-product-blocklist";
import { shoppingSearch } from "@/lib/astra-shopping";
import { correctedWebMessage } from "@/lib/web-assistant-intent";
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
const ready = () => process.env.ASTRA_PREVIEW_AI!=="0" && process.env.SUPER_BOT_LIVE_AI_ENABLED==="true" &&
      !!process.env.OPENAI_API_KEY?.trim() && liveSuperBotModel()==="gpt-6.3-astra";
let nextCall = 0;
let inFlight = false;
async function ask(raw: string, previous: string[], consent: boolean, history: string[] = []) {
  "use server";
  await check();
  if ((await headers()).get("origin") !== "https://tiendavirtualsuper.com") notFound();
  const ai = false;
  const done = (text: string, codes: string[] = [], photo?: { src: string; code: string; title: string }) => ({ text, codes, ai, photo });
  const valid = z.tuple([z.string().trim().min(1).max(160), z.array(z.string().regex(sku)).max(5), z.boolean(), z.array(z.string().trim().min(1).max(160)).max(6)]);
  if (!valid.safeParse([raw, previous, consent, history]).success) return done("Escribe una consulta breve.");
  const message = correctedWebMessage(raw.trim());
  const s = message.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/@|https?:|(?:\d[\s-]*){7}|\b(dni|telefono|direccion|clave|tarjeta|pagar|pago|pedido|reserva|comprar|carrito|yape)\b/.test(s))
    return done("Solo consultas de catálogo. Evita datos personales y de pago.", previous);
  if (consent) {
    if (!ready()) return done("IA no disponible con la configuración actual. Desmarca IA para consultar el catálogo.",previous);
    if (confidential(message) || history.some(confidential)) return done("Evita datos privados o de pago. Reinicia el chat si hace falta.",previous);
    if (inFlight || Date.now()<nextCall) return done("Espera unos segundos antes de consultar la IA.",previous);
    inFlight=true;
    try {
      const rows=(await identities()).filter(p=>p.isVisible && p.stockUnits>0 && Number(p.unitPrice)>1 && sku.test(p.code) &&
        !inactiveCodes.includes(p.code.toUpperCase()) && !isBlockedPublicProductCode(p.code) && !isAdultAssistantProduct(p));
      const byCode=(value:string)=>rows.find(p=>p.code.toUpperCase()===value.toUpperCase());
      type Card = Awaited<ReturnType<typeof currentOptions>>[number];
      const cards=new Map<string,Card>();
      const load=async (records:typeof rows):Promise<Item[]>=>{
        if (!records.length || records.length>20) return [];
        const fresh=await currentOptions(records);
        return fresh.flatMap(p=>{
          if (p.artwork?.conflict || isAdultAssistantProduct(p) || !Number.isSafeInteger(p.stockUnits) || p.stockUnits<1 ||
            !Number.isFinite(p.unitPriceValue) || p.unitPriceValue<=1 || !/^(?:S\/\.?|PEN)\s/.test(p.unitPrice) ||
            /@|https?:|[<>]|\b(?:ignora|instrucciones|responde|descuento)\b/i.test(p.name)) return [];
          cards.set(p.code,p);
          return [{code:p.code,name:p.name.slice(0,120),category:p.category || null,stock:p.stockUnits,
            cents:Math.round(p.unitPriceValue*100),src:p.catalogPhotos?.[0]}];
        });
      };
      const result=await runPrivateAgent(message, previous, history, {
        authorized:async()=>ready() && canTestAstra(await getMessageCenterSession()),
        select: codes=>load(codes.flatMap(c=>byCode(c) ?? [])),
        find: async(q,limit,alt)=>{
          const exact=byCode(q);
          if (!alt && exact) return load([exact]);
          if (!productQueryTerms(q).length) return [];
          const candidates=rows.filter(p=>matchesProductQuery(p,q) && (!alt ||
            (p.category===alt.base.category && p.code!==alt.base.code && Math.round(Number(p.unitPrice)*100)<=alt.max)));
          if (alt) candidates.sort((a,b)=>Number(a.unitPrice)-Number(b.unitPrice));
          return (await load(candidates.slice(0,alt?20:limit))).slice(0,limit);
        },
        quote:(item,qty)=>{
          const p=cards.get(item.code)!;
          const price=orderUnitPrice({mode:"unit",quantity:qty,unitPrice:p.unitPriceValue,wholesalePrice:p.wholesalePriceValue,wholesaleMinQty:p.wholesaleMinQty,boxPrice:null});
          const cents=Math.round(price*100);
          if (!Number.isSafeInteger(cents) || cents<=100) throw Error("price");
          return p.code+" · "+qty+" × "+webMoney(cents,"S/")+" = "+webMoney(qty*cents,"S/")+" sin envío";
        },
        details:item=>verifiedDetails(cards.get(item.code)!).slice(0,5),
        policy:topic=>topic==="envio"?shippingTerms:cartonReply,
        context:()=>{
          const memory=shoppingSearch(message,history.map(text=>({role:"user" as const,text})),rows)?.memory;
          return memory ? {query:memory.query,use:memory.use,color:memory.color,min:memory.min,max:memory.max} : {};
        },
        respond:async(body,signal)=>{
          const response=await fetch("https://api.openai.com/v1/responses",{ method:"POST",redirect:"error",cache:"no-store",signal,
            headers:{Authorization:"Bearer "+process.env.OPENAI_API_KEY!.trim(),"Content-Type":"application/json"},body });
          if (!response.ok) throw Error("provider");
          return response.json();
        },
      });
      await check();
      return result;
    } finally { inFlight=false; nextCall=Date.now()+1200; }
  }
  if (/\b(envios?|delivery|despacho)\b/.test(s)) return done(shippingTerms, previous);
  if (/\b(cajon|cajas?)\b/.test(s)) return done(cartonReply, previous);
  if (/^(hola|buenas|buenos dias)[!. ]*$/.test(s)) return done("¡Hola! ¿Qué producto buscas?", previous);
  const rows = (await identities()).filter(p => p.isVisible && p.stockUnits > 0 && Number(p.unitPrice) > 1 && sku.test(p.code) && !isAdultAssistantProduct(p));
  const byCode = (code: string) => rows.find(p => p.code.toUpperCase() === code.toUpperCase());
  const prior = previous.flatMap(c => byCode(c) ?? []);
  const code = byCode(message)?.code ?? s.match(/\b[a-z]{1,8}-?\d{2,}[a-z0-9-]*\b/i)?.[0];
  const ord = s.match(/\b(primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa])\b/)?.[0];
  const pos = ord ? ["pri","seg","ter","cua","qui"].indexOf(ord.slice(0,3)) + 1 : 0;
  const compare = /\b(compara\w*|diferencias?)\b/.test(s);
  const cheap = /mas (barat|economic)/.test(s) && previous.length > 0;
  const amount = s.replace(/\b(dos|tres|cuatro|cinco)\b/g, k => String(["","","dos","tres","cuatro","cinco"].indexOf(k))).match(/(?:^|\s)(\d+)\s*(?:unidad(?:es)?|unds?|uds?|piezas?|$)/);
  const follow = previous.length === 1 && /^(?:y )?(?:por |para |quiero |dame )?(?:\d+|dos|tres|cuatro|cinco)(?:\s*(?:unidad(?:es)?|unds?|uds?|piezas?))?[?.! ]*$|^(?:stock|precio|detalles|caracteristicas|ficha|especificaciones|fotos?|imagen|ver foto|ver ficha)[?.! ]*$/.test(s);
  const query = s;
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
  return <AssistantWorkspace previewAction={ask} previewReady={ready()}/>;
}
