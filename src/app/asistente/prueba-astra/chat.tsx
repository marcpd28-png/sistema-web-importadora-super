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
// Never send the whole inventory to the browser or to the model.
async function catalogPage(raw: string, offset: number) {
  "use server";
  await check();
  if ((await headers()).get("origin") !== "https://tiendavirtualsuper.com") notFound();
  const valid = z.tuple([z.string().trim().min(1).max(160),z.number().int().min(0).max(100000)]);
  if (!valid.safeParse([raw,offset]).success || !productQueryTerms(raw).length || confidential(raw)) return;
  const rows = (await identities()).filter(p=>p.isVisible && p.stockUnits>0 && Number(p.unitPrice)>1 && sku.test(p.code) &&
    !inactiveCodes.includes(p.code.toUpperCase()) && !isBlockedPublicProductCode(p.code) && !isAdultAssistantProduct(p) && matchesProductQuery(p,raw));
  const items: {src:string; title:string; code:string; price:string}[]=[];
  let index=offset;
  do {
    const batch=rows.slice(index,index+16);
    if (!batch.length) break;
    index+=batch.length;
    for (const p of await currentOptions(batch)) {
      if (p.artwork?.conflict || isAdultAssistantProduct(p) || p.stockUnits<1 || !(p.unitPriceValue>1) || !/^(?:S\/\.?|PEN)\s/.test(p.unitPrice)) continue;
      items.push({src:p.catalogPhotos?.[0] || "",title:p.name,code:p.code,price:p.unitPrice});
    }
  } while (items.length<5 && index<rows.length && index-offset<64);
  return {query:raw,items,next:index<rows.length?index:null};
}

// Private preview only. Keep photos, catalog cards, errors and sensitive replies intact.
function withTone(text: string, discounted = false) {
  if (!text || /\p{Extended_Pictographic}/u.test(text)) return text;
  if (text === shippingTerms) return "🚚 " + text;
  if (text === cartonReply) return "📦 " + text;
  if (text.includes(" · Solo hay ")) return "📦 " + text;
  if (discounted && text.includes(" × ") && text.includes(" sin envío")) {
    return "🔥 Precio mayorista aplicado\n" + text;
  }
  if (text.includes("Stock: ")) return "📦 " + text;
  if (text.includes(" × ") && text.includes(" sin envío")) return "✅ " + text;
  if (text.includes(shippingTerms)) return "🚚 " + text;
  return text;
}

// A quote is only a hint for this private conversation. It never creates an order.
const previewQuote = z.object({ code: z.string().regex(sku), qty: z.number().int().min(1).max(99), cents: z.number().int().positive() });
type PreviewQuote = z.infer<typeof previewQuote>;
type CurrentCard = Awaited<ReturnType<typeof currentOptions>>[number];
const attributes = [
  [/\b(?:watts?|wats?|vatios?|potencia|consumo|w)\b/, /\b(?:potencia|consumo)\b|\d\s*(?:w|kw|watts?|vatios?)\b/i, "la potencia"],
  [/\b(?:voltaje|voltios?|tension)\b/, /voltaje|voltios|tensión|\d\s*v\b/i, "el voltaje"],
  [/\b(?:colores?|variantes?)\b/, /\bcolores?\b|\bcolor\b|\bvariantes?\b/i, "los colores disponibles"],
  [/\b(?:autonomia|dura|duracion)\b/, /autonomía|duración|horas? de uso/i, "la autonomía"],
  [/\b(?:bateria|recargable|carga|usb)\b/, /batería|recargable|carga|usb/i, "la batería o la carga"],
  [/\b(?:medidas?|dimensiones|tamano|altura|ancho|largo)\b/, /medidas?|dimensiones|tamaño|altura|ancho|largo|\d\s*cm\b/i, "las medidas"],
  [/\b(?:velocidades|velocidad)\b/, /velocidad/i, "las velocidades"],
  [/\b(?:incluye|trae|accesorios|control remoto)\b/, /incluye|contiene|accesorios|control remoto/i, "los accesorios"],
  [/\b(?:material|materiales|peso|capacidad|garantia|rosca|lumens?|lumenes)\b/, /material|peso|capacidad|garantía|rosca|lúmenes|\d\s*lm\b/i, "esa característica"],
] as const;
function answerSpec(p: CurrentCard, question: string) {
  const topic = attributes.find(([pattern]) => pattern.test(question));
  const facts = verifiedDetails(p);
  const image = p.catalogPhotos?.[0]?.split("?")[0];
  // Transcriptions are tied to the reviewed model AND media revision.
  if (p.code === "N1009" && /\bLE-ST220\b/i.test(p.name) && image?.endsWith("/erp-n1009-8f3d107996b1.webp")) {
    if (topic === attributes[0]) return "La luz LED del N1009 es de 80 W y el calefactor alcanza hasta 1200 W. La ficha no indica la potencia del ventilador por separado.";
    facts.unshift("Iluminación LED de 80 W y calefactor de hasta 1200 W.", "Rosca E27.", "Incluye control remoto.", "Tres temperaturas de luz: 3000 K, 4000 K y 6000 K.");
  }
  if (p.code === "N1153" && /\bFS-322A\b/i.test(p.name) && image?.endsWith("/erp-n1153-0c23d4116ac4.webp")) {
    if (topic === attributes[2]) return "La ficha del N1153 muestra varios colores. No tengo disponibilidad confirmada por color. ¿Cuál prefieres?";
    facts.unshift("Batería recargable por USB.", "Flujo de aire regulable.");
  }
  const specific = topic === attributes[8] ? question.match(attributes[8][0])?.[0] : undefined;
  const matches = topic ? facts.filter(line => topic[1].test(line) && (!specific || line.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().includes(specific))) : facts;
  if (!matches.length) return "No tengo datos verificados sobre " + (topic?.[2] ?? "esa característica") + " del " + p.code + ". Una asesora puede confirmarlo antes de tu compra.";
  return "Según la ficha de " + p.code + "\n" + [...new Set(matches)].slice(0, topic ? 3 : 5).join("\n");
}

async function ask(raw: string, previous: string[], consent: boolean, history: string[] = [], pending?: PreviewQuote) {
  "use server";
  await check();
  if ((await headers()).get("origin") !== "https://tiendavirtualsuper.com") notFound();
  const ai = false;
  const done = (text: string, codes: string[] = [], photo?: { src: string; code: string; title: string }) => ({ text, codes, ai, photo });
  const valid = z.tuple([z.string().trim().min(1).max(160), z.array(z.string().regex(sku)).max(5), z.boolean(), z.array(z.string().trim().min(1).max(160)).max(6), previewQuote.optional()]);
  if (!valid.safeParse([raw, previous, consent, history, pending]).success || (pending && (previous.length !== 1 || previous[0] !== pending.code))) return done("Escribe una consulta breve.");
  const message = correctedWebMessage(raw.trim());
  const s = message.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const plain = s.replace(/[¡!¿?,.]/g," ").replace(/\s+/g," ").trim();
  const confirm = !!pending && /^(?:si|si confirmo|si por favor|confirmo|confirmar|confirmar pedido|confirmar y ver pago|quiero pagar|vamos al pago)$/.test(plain);
  if (pending && /^(?:no|cancelar|cancela|mejor no)$/.test(plain)) return done("De acuerdo. No se ha generado ningún pedido.", previous);
  if (!confirm && /@|https?:|(?:\d[\s-]*){7}|\b(dni|telefono|direccion|clave|tarjeta|pagar|pago|pedido|reserva|comprar|carrito|yape)\b/.test(s))
    return done("Solo consultas de catálogo. Evita datos personales y de pago.", previous);
  if (/\b(reclamos?|quejas?|devolucion|reembolso|estafa|defectuoso|defectuosa|cobro|cobraron|pague|pago fallido|no llego|no funciona)\b/.test(s))
    return done("Lamento el inconveniente. En esta prueba solo puedo consultar el catálogo. Para revisar tu caso, contacta a una asesora sin compartir datos de pago aquí.", previous);
  if (/^[¡!¿? ]*(hola|buenas|buen(os)? dias|buenas (tardes|noches)|hola buenas|holi)[!.? ]*$/.test(s))
    return done("¡Hola! 😊 ¿Qué producto estás buscando?", previous);
  if (/^[¡! ]*(muchas gracias|gracias|mil gracias|ok gracias|gracias por la ayuda)[!. ]*$/.test(s))
    return done("¡Con gusto! 😊 Si quieres ver otro producto, dime su nombre o código.", previous);
  if (/^[¡! ]*(adios|hasta luego|chau|chao)[!. ]*$/.test(s))
    return done("¡Hasta pronto! Que tengas un buen día 😊", previous);
  const stock = /\b(stock|stok|disponibilidad|disponibles?|cuant[ao]s (?:unidades )?(?:hay|quedan|tienes|tienen))\b/.test(s);
  const count = /\b(cuant[ao]s? (?:unidades |en )?(?:stock|hay|quedan|tienes|tienen|disponibles?)|stock (?:exacto|total|actual)|cantidad (?:disponible|en stock))\b/.test(s);
  const spec = attributes.some(([pattern])=>pattern.test(s)) || /\b(detalles|caracteristicas|especificaciones|ficha tecnica)\b/.test(s);
  const pricing = /\b(precios?|cuanto (?:vale|cuesta|sale|esta)|cotiza\w*|total)\b/.test(s);
  const singleQty = /^(?:si |confirmo )?(?:quiero |dame |llevo |serian )?(?:\d{1,2}|dos|tres|cuatro|cinco)(?:\s*(?:unidad(?:es)?|unds?|uds?|piezas?))?(?: por favor)?$/.test(plain);
  const exactCodes = [...new Set(s.match(/\b[a-z]{1,8}-?\d{2,}[a-z0-9-]*\b/g) ?? [])];
  const explicit = exactCodes.length === 1 ? exactCodes[0] : undefined;
  const complex = /\b(compara\w*|alternativa\w*|similar\w*|mas barato|diferencia\w*|otros?|en vez|menos|agrega\w*|quita\w*)\b/.test(s) || exactCodes.length > 1;
  const direct = !complex && (confirm || singleQty || spec || stock || pricing || !!explicit && /\b(\d+|dos|tres|cuatro|cinco)\b/.test(s));
  if (direct && !explicit && previous.length !== 1 && /^(?:hay |tienen |tienes )?(?:stock|stok|disponibilidad|disponible)$/.test(plain))
    return done("¿Qué producto te interesa y cuántas unidades necesitas? Así puedo comprobar la disponibilidad 😊");
  const browse=s.replace(/[?.!¿¡]/g,"").trim().replace(/^(?:hola[,! ]+)?(?:tienes?|tienen|busco|buscaba|muestrame|quiero ver|ver|catalogo de|me muestras|quisiera ver|hay)\b\s*/i,"").trim();
  if (!direct && browse && !/\d|\b(precio|stock|stok|envio|envios|delivery|caja|cajon|compara\w*|primero|segundo|tercero|cuarto|quinto|cuanto|unidades|baratos?|cotiza\w*|ese|esa|estos|esas|detalles|ficha|foto|caracteristicas|disponibilidad|tres|dos|cuatro|mas|hola|anterior|mismo|lo|precio|presupuesto)\b/.test(browse) && productQueryTerms(browse).length) {
    const catalog=await catalogPage(browse,0);
    if (catalog?.items.length) return {...done("",catalog.items.slice(0,5).map(p=>p.code)),catalog};
  }
  if (consent && !direct) {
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
      let search="";
      let discounted = false;
      const result=await runPrivateAgent(message, previous, history, {
        authorized:async()=>ready() && canTestAstra(await getMessageCenterSession()),
        select: codes=>load(codes.flatMap(c=>byCode(c) ?? [])),
        find: async(q,limit,alt)=>{
          if (!alt) search=q;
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
          if (qty >= p.wholesaleMinQty && price === p.wholesalePriceValue && cents < Math.round(p.unitPriceValue * 100)) discounted = true;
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
      if (search && result.trace.tools.includes("buscar_productos") && result.trace.tools.every(n=>["buscar_productos","consultar_contexto_comercial"].includes(n)) && result.codes.length && !/\b(stock|cotiza|precio|unidades)\b/.test(s)) {
        const catalog=await catalogPage(search,0);
        if (catalog?.items.length) return {...result,text:"",codes:catalog.items.slice(0,5).map(p=>p.code),catalog};
      }
      const safeText = count ? result.text : result.text.replace(/ · Stock: \d+(?: unidades\.)?/g,"").replace(/Solo hay \d+ unidades disponibles\./g,"No hay suficientes unidades para esa cantidad.");
      const item = result.codes.length === 1 && result.trace.tools.some(name=>["consultar_precio","consultar_stock","consultar_especificaciones","obtener_producto"].includes(name)) ? cards.get(result.codes[0]) : undefined;
      const photo = item?.catalogPhotos?.[0] ? {src:item.catalogPhotos[0],code:item.code,title:item.name} : result.photo;
      return { ...result, photo, text: withTone(safeText, discounted) };
    } finally { inFlight=false; nextCall=Date.now()+1200; }
  }
  if (/\b(envios?|delivery|despacho)\b/.test(s)) return done(withTone(shippingTerms), previous);
  if (/\b(cajon|cajas?)\b/.test(s)) return done(withTone(cartonReply), previous);
  const rows = (await identities()).filter(p => p.isVisible && p.stockUnits > 0 && Number(p.unitPrice) > 1 && sku.test(p.code) && !inactiveCodes.includes(p.code.toUpperCase()) && !isBlockedPublicProductCode(p.code) && !isAdultAssistantProduct(p));
  const byCode = (code: string) => rows.find(p => p.code.toUpperCase() === code.toUpperCase());
  const prior = previous.flatMap(c => byCode(c) ?? []);
  const code = byCode(message)?.code ?? s.match(/\b[a-z]{1,8}-?\d{2,}[a-z0-9-]*\b/i)?.[0];
  const ord = s.match(/\b(primer[oa]?|segund[oa]|tercer[oa]?|cuart[oa]|quint[oa])\b/)?.[0];
  const pos = ord ? ["pri","seg","ter","cua","qui"].indexOf(ord.slice(0,3)) + 1 : 0;
  const compare = /\b(compara\w*|diferencias?)\b/.test(s);
  const cheap = /mas (barat|economic)/.test(s) && previous.length > 0;
  const amount = s.trim().replace(/[?!.]+$/, "").replace(/\b(dos|tres|cuatro|cinco)\b/g, k => String(["","","dos","tres","cuatro","cinco"].indexOf(k))).match(/(?:^|\s)(\d+)\s*(?:unidad(?:es)?|unds?|uds?|piezas?|(?=(?:de(?:l)?\s+)?[a-z]{1,8}-?\d{2,})|$)/);
  const remainder = plain.replace(/\b(?:y|me|dices|dime|hay|tienes?|tienen|esta|estan|que|cuant[ao]s?|el|la|lo|de|del|para|por|ese|esa|este|esta|en|son|es|su|cual|favor|unidades?|disponibles?|viene|trae|incluye|cuesta|precio|stock|stok|quedan|disponibilidad|dura|exacto|actual|total|caracteristicas|detalles|especificaciones|tres|dos|cuatro|cinco|\d{1,2})\b/g," ");
  const topic = attributes.find(([pattern])=>pattern.test(s));
  const contextOnly = direct && (confirm || singleQty || !(topic ? remainder.replace(topic[0]," ") : remainder).trim());
  const follow = previous.length === 1 && (contextOnly || /^(?:y )?(?:por |para |quiero |dame )?(?:\d+|dos|tres|cuatro|cinco)(?:\s*(?:unidad(?:es)?|unds?|uds?|piezas?))?[?.! ]*$|^(?:stock|precio|detalles|caracteristicas|ficha|especificaciones|fotos?|imagen|ver foto|ver ficha)[?.! ]*$/.test(s));
  const query = direct && !code && !contextOnly ? plain.replace(/\b(tienen|tienes|hay|disponibilidad|stock|stok|disponibles?|cuantos|watts|wats|vatios|potencia|tiene|del|de|el|la|precio|cuanto|cuesta)\b/g," ").replace(/\s+/g," ").trim() : s;
  const reuse = !code && (pos > 0 || follow || compare || cheap);
  if (reuse && (!prior.length || prior.length !== previous.length || pos > prior.length)) return done("Busca nuevamente el producto por nombre o código.");
  const selected = code ? byCode(code) : pos ? prior[pos-1] : undefined;
  const candidates = selected ? [selected] : code ? [] : reuse ? prior : productQueryTerms(query).length ? rows.filter(p => matchesProductQuery(p, query)).slice(0,5) : [];
  const cards = (await currentOptions(candidates)).filter(p => !p.artwork?.conflict && !isAdultAssistantProduct(p) && p.stockUnits > 0 && p.unitPriceValue > 1 && /^(?:S\/\.?|PEN)\s/.test(p.unitPrice));
  if (!cards.length) return done("No encontré una opción disponible con precio confirmado. Prueba otro nombre o código.", previous);
  if (cheap) cards.sort((a,b) => a.unitPriceValue - b.unitPriceValue);
  if (cards.length > 1) {
    const codes=cards.map(p=>p.code);
    if (compare) return done(withTone(cards.map(p=>p.code+" · "+p.unitPrice+(count ? " · Stock: "+p.stockUnits : "")).join("\n")),codes);
    const expanded = reuse ? undefined : await catalogPage(query,0);
    const catalog=expanded?.items.length ? expanded : {query,items:cards.map(p=>({title:p.name,code:p.code,price:p.unitPrice,src:p.catalogPhotos?.[0]||""})),next:null};
    return {...done("",catalog.items.slice(0,5).map(p=>p.code)),catalog};
  }
  const p = cards[0];
  const codes = [p.code];
  // Only the server can select a catalog photo, after refreshing the exact SKU.
  const src = p.catalogPhotos?.[0];
  const photo = src ? {src,code:p.code,title:p.name} : undefined;
  const show = (text:string) => done(text, codes, photo);
  const units = amount && !byCode(message) && (follow || !!pos || !!code || /\b(?:por|unidad(?:es)?|unds?|uds?|piezas?)\b/.test(s));
  const qty = confirm && pending ? pending.qty : units && amount ? Number(amount[1]) : undefined;
  const technical = spec ? answerSpec(p,s) : "";
  const available = count ? "Hay " + p.stockUnits + " unidades disponibles. " : "";
  if (qty === undefined) {
    const parts = [technical];
    if (pricing) parts.push("El precio por unidad de " + p.code + " es " + p.unitPrice + ".");
    if (stock) parts.push(available + "¿Cuántas unidades deseas? Así verifico si hay suficiente stock 😊");
    if (technical || pricing || stock) return show(parts.filter(Boolean).join("\n"));
    return show(src ? "" : p.name + " · " + p.unitPrice);
  }
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 99 || /\d[.,]\d|[-+]\d+\s+unid/.test(s)) return show("Indica de 1 a 99 unidades enteras.");
  if (qty > p.stockUnits) return show(available + "No hay suficientes unidades de " + p.code + " para esa cantidad. ¿Quieres que verifique una cantidad menor?");
  const price = orderUnitPrice({mode:"unit", quantity:qty, unitPrice:p.unitPriceValue, wholesalePrice:p.wholesalePriceValue, wholesaleMinQty:p.wholesaleMinQty, boxPrice:null});
  const cents = Math.round(price*100);
  if (!Number.isSafeInteger(cents*qty) || cents<=100) return show("Déjame verificar el precio con una asesora antes de continuar.");
  const discounted = qty >= p.wholesaleMinQty && price === p.wholesalePriceValue && cents < Math.round(p.unitPriceValue * 100);
  const line = p.code + " · " + qty + " × " + webMoney(cents,"S/") + " = " + webMoney(cents*qty,"S/") + " sin envío";
  const same = pending !== undefined && pending.code === p.code && pending.qty === qty;
  if (same && pending?.cents === cents && (confirm || (singleQty && !/[?¿]/.test(s)))) {
    return {...show("✅ Pedido de prueba confirmado\n" + line + "\nElige cómo simular el pago. No hagas ninguna transferencia."), payment: true};
  }
  const readyText = "Sí, hay disponibilidad para " + qty + (qty === 1 ? " unidad." : " unidades.");
  const text = [same && pending?.cents !== cents ? "El precio cambió. Revisa el nuevo total." : "", technical, available || readyText,
    discounted ? "🔥 Precio mayorista aplicado" : "", line, "¿Confirmas esta cantidad para pasar al pago de prueba?"].filter(Boolean).join("\n");
  return {...show(text), quote:{code:p.code,qty,cents}};
}

export default async function AstraWeb() {
  await check();
  return <AssistantWorkspace previewAction={ask} previewPage={catalogPage} previewReady={ready()}/>;
}
