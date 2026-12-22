import type { Prisma } from "@prisma/client";
import { catalogFamilyKey } from "./catalog-product-family";
import { getPublicProductName } from "./product-name";
import { salesGuard } from "./astra-eligibility";
import { buildSellableProductWhere } from "./store-shared";
import { orderUnitPrice, webMoney } from "./web-order";
import { offerQuantity } from "./astra-requests";
import { words } from "./astra-policy";
import { isAdultAssistantProduct } from "./shop-assistant";

export function followQuantity(q: string) {
  if (/^(?:el |la |opcion )/.test(q) && q !== "la docena") return;
  const text = q
    .replace(/^(?:y |entonces )/, "")
    .replace(
      /^(?:me interesa[n]?|me quedo con|quiero llevar|voy a llevar|me das|dame|mandame|me llevo|llevare|quisiera comprar) /,
      "",
    )
    .replace(
      /^(?:a cuanto|cuanto (?:me )?(?:quedan?|costarian?|saldrian?|serian?|sale[n]?|cuestan?|cobras?|cobran?)) (?:por |en |para |si (?:me )?llevo )?(?:las? |los? )?/,
      "",
    )
    .replace(
      / (?:en total|en cuanto me sale[n]?|cuanto (?:me )?(?:serian?|cuestan?|sale[n]?|saldrian?)|cuanto en total)$/,
      "",
    )
    .replace(/^(?:de )?(?:ese|este) /, "");
  return offerQuantity(text === "docena" ? "la docena" : text);
}
export const hesitation = (q: string) =>
  /^(?:(?:gracias |ok |ya )?(?:lo (?:voy a pensar|pensare|consultare)|voy a pensarlo|te aviso|luego te aviso|mas tarde|ahorita no|ahora no|no gracias|ya no quiero|no me interesa))(?: gracias)?$/.test(
    q,
  );
// Only explicit counts are quantities. A counteroffer is never a price source.
export function fixedPriceRequest(raw: string) {
  if (/[@<>$:+−-]|www\.|\d{7}/i.test(raw)) return;
  let s = words(raw).replace(/^(?:hola |y |pero |amigo |amiga ){1,3}/, "").replace(/ (?:por favor|porfa|xfa)$/, "");
  const count = /\bdejas? por \d/.test(s) ? null : /^(?:si (?:me )?llevo|por|para|llevando) ([1-9]\d?|una?|dos|tres)(?: unidades?| piezas?)? /.exec(s)
    ?? / (?:si (?:me )?llevo|por|para|llevando) ([1-9]\d?|una?|dos|tres)(?: unidades?| piezas?)?$/.exec(s);
  if (count) s = s.replace(count[0],"");
  if (![
    /^(?:esta |es |muy |demasiado |me parece |un poco |bien ){0,4}(?:car[oa]s?|carisim[oa]s?|kar[oa])(?: hay descuento| me haces descuento| cuanto es lo menos)?$/,
    /^(?:cuanto es |cual es |cuanto seria )?(?:tu |su |el |lo )?(?:menos|ultimo precio|mejor precio|precio final|precio minimo|precio fijo)$/,
    /^(?:no hay |hay |tienes? |tienen |haces? |hacen |me haces? |me das? |me puedes? hacer |me podrias? hacer |quiero |dame )?(?:algun |un |una |mas |mejor |otro |otra )?(?:descuento|descuentos|descuentito|dcto|rebaja|rebajita|precio especial|mejor precio)$/,
    /^(?:es )?negociable$|^(?:no )?(?:me )?(?:puedes? |podrias? )?(?:bajar(?:le)?|rebajar(?:me)?)(?: el precio| algo| un poco| mas)?$/,
    /^(?:a |en )?cuanto (?:me )?l[oa] dejas?$/,
    /^(?:(?:me )?l[oa] dejas? (?:a|en|por)|te (?:doy|ofrezco)) (?:s )?\d{1,5}(?: \d\d)?(?: soles)?$/,
    /^(?:me haces |me das |hay )?(?:un )?\d{1,2} (?:de )?descuento$/,
  ].some(rule => rule.test(s))) return;
  return { qty: count ? Number(count[1]) || (count[1]==="tres"?3:count[1]==="dos"?2:1) : undefined };
}
export const objection = (q: string) =>
  !!fixedPriceRequest(q) ||
  /^(?:(?:y |pero |esta |es |me parece |hay |tienen |tienes |algo |uno |una |otra opcion |algun |me haces |me puedes hacer |el |un |esta muy |esta un poco |un poco |muy ){0,4})(?:car[oa]s?|carisim[oa]|mucho|mas (?:barat[ao]|economic[ao])|descuentos?|rebaja|ultimo precio|precio final|mejor precio|a menos|a cuanto (?:me )?lo dejas|cuanto menos|me lo dejas a menos|puedes bajar el precio)(?: por favor)?$/.test(
    q,
  );
export const readyToBuy = (q: string) =>
  /^(?:si )?(?:me interesa(?: (?:este|ese|esta|esa)(?: producto| modelo)?)?|lo quiero|quiero ese|esa quiero|ese quiero|este deseo|quiero ese producto|quisiera comprar este producto|quiero comprar|me lo llevo|lo llevo|me quedo con (?:ese|este)|como (?:hago|puedo) (?:para )?(?:comprar(?:lo)?|pedir(?:lo)?|hacer (?:el|mi|un) pedido)|como compro|hacer pedido|comprar|quiero pedir|quiero hacer (?:un|mi) pedido|quiero (?:este|esta) (?:producto|modelo))$/.test(
    q,
  );
export const addOnQuestion = (q: string) =>
  /^(?:y )?(?:que (?:mas (?:necesito|le puedo agregar|puedo agregar)|accesorios? (?:tienes|tienen|me recomiendas|puedo agregar|venden))|(?:tienes|vendes|hay|venden) (?:accesorios|memoria|tarjeta de memoria|micro ?sd)(?: para (?:ese|este|esa|esta)(?: modelo| camara)?)?)$/.test(
    q,
  );

const fields = {
  code: true,
  name: true,
  stockUnits: true,
  unitPrice: true,
  wholesalePrice: true,
  wholesaleMinQty: true,
  technicalSpecs: true,
  category: true,
  brand: true,
} satisfies Prisma.ProductSelect;
type Row = Prisma.ProductGetPayload<{ select: typeof fields }>;
export function effective(
  row: Pick<Row, "unitPrice" | "wholesalePrice" | "wholesaleMinQty">,
  quantity: number,
) {
  return Math.round(
    100 *
      orderUnitPrice({
        mode: "unit",
        quantity,
        unitPrice: Number(row.unitPrice),
        boxPrice: null,
        wholesalePrice: row.wholesalePrice === null ? null : Number(row.wholesalePrice),
        wholesaleMinQty: row.wholesaleMinQty,
      }),
  );
}
const money = (n: number) => webMoney(n, "S/");
const label = (p: Row) => getPublicProductName(p.name).replace(/\s+/g, " ").slice(0, 66) + " (" + p.code + ")";
const safe = (p: Row) =>
  !isAdultAssistantProduct(p) && /^[\w-]{2,48}$/.test(p.code) && !/[<>@\r\n]|https?:|www\./i.test(p.name);
const eligible = {
  AND: [buildSellableProductWhere(), salesGuard],
  unitPrice: { gt: 1 },
  stockUnits: { gt: 0 },
};
const mounting = (name: string) =>
  words(name).match(/\b(foco|torre|pedestal|pared|techo|mesa|portatil|cuello|mano|piso)\b/)?.[1];
export function comparable(a: string, b: string) {
  const wearable = (s:string)=>/\b(?:smart ?watch|reloj inteligente)\b/.test(words(s));
  const cooler = (s:string)=>/\benfriador de aire\b/.test(words(s));
  const kids = (s:string)=>/\b(?:kids|infantil|ninos)\b/.test(words(s));
  if (kids(a)!==kids(b) || cooler(a)!==cooler(b) || wearable(a)!==wearable(b)) return false;
  if(wearable(a))return !/\b(?:cable|mica|correa|repuesto|cargador|funda|protector|soporte|combo|kit)\b/.test(words(a+" "+b)) &&
    (!/\b(?:negro|black)\b/.test(words(a)) || /\b(?:negro|black)\b/.test(words(b)));
  if(cooler(a)) return !/\b(?:celular|telefono|laptop|auto|carro|repuesto|filtro|soporte|cable)\b/.test(words(a+" "+b));
  const family = (text: string) =>
    /\bfoco ventilador\b/.test(words(text)) ? "fan" : catalogFamilyKey(text, "name");
  const key = family(a);
  if (
    !key ||
    !["fan", "speaker", "powerbank", "projector", "headphone", "tablet", "microphone"].includes(key) ||
    family(b) !== key
  )
    return false;
  if (
    /\b(?:soporte|funda|repuesto|adaptador|estuche|protector|cable|combo|kit|reparacion)\b/.test(
      words(a + " " + b),
    )
  )
    return false;
  if (key === "fan" && (!mounting(a) || mounting(a) !== mounting(b))) return false;
  return true;
}
type Tx = Prisma.TransactionClient;
export function spendingLimit(raw:string){
  const m=/^(?:(?:mi )?presupuesto(?: es)?(?: de)?|solo tengo|tengo hasta|puedo pagar hasta|maximo|hasta)\s+(?:s\/\.?\s*)?([1-9]\d{0,4})(?:[.,](\d{2}))?(?: soles)?[!?.]?$/i.exec(raw.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim());
  return m ? Number(m[1])*100+Number(m[2]??0) : undefined;
}

export async function withinBudget(tx:Tx,code:string,qty:number,limit:number){
  const current=await tx.product.findFirst({where:{...eligible,code},select:fields});
  if(!current||!safe(current)||qty<1||!Number.isInteger(qty))return;
  const fits=(row:Row)=>row.stockUnits>=qty && effective(row,qty)*qty<=limit;
  const candidates=fits(current)?[current]:current.category?await tx.product.findMany({
    where:{...eligible,category:current.category,stockUnits:{gte:qty}},select:fields,orderBy:{unitPrice:"asc"},take:500
  }):[];
  const row=candidates.find(p=>safe(p)&&fits(p)&&(p.code===current.code||comparable(current.name,p.name)));
  if(!row)return;
  const price=effective(row,qty);
  return {code:row.code,text:(row.code===code?"Entra en tu presupuesto. ":"Una alternativa dentro de tu presupuesto es ")+label(row)+
    "\n"+qty+" × "+money(price)+" = "+money(price*qty)+". Envío por cotizar.\n¿Te preparo "+(qty===1?"una unidad":qty+" unidades")+" de este modelo?"};
}
export async function budgetOption(tx: Tx, code: string, qty: number,mode:import("./astra-policy").Training["objection"]="compare") {
  const p = await tx.product.findFirst({ where: { ...eligible, code }, select: fields });
  if (!p || !safe(p) || qty > p.stockUnits) return;
  const cents = effective(p, qty);
  const details = label(p) + " · " + qty + " × " + money(cents) + " = " + money(cents * qty) + ".";
  const tier = p.wholesaleMinQty;
  const less =
    qty < tier && tier <= p.stockUnits && effective(p, tier) < cents
      ? " Desde " + tier + " unidades, " + money(effective(p, tier)) + " c/u."
      : "";
  if(mode==="published")return {text:details+less+"\nMantenemos los precios publicados. ¿Cuántas unidades necesitas?"};
  if(mode==="budget")return {text:details+less+"\n¿Qué presupuesto tienes para buscar otra opción?"};
  const options = p.category
    ? await tx.product.findMany({
        where: { ...eligible, category: p.category, stockUnits: { gte: qty }, code: { not: p.code } },
        select: fields,
        orderBy: { code: "asc" },
        take: 500,
      })
    : [];
  const alt = options
    .filter((r) => safe(r) && comparable(p.name, r.name) && effective(r, qty) < cents)
    .sort((a, b) => effective(a, qty) - effective(b, qty))[0];
  if (!alt) return { text: details + less + "\n¿Qué presupuesto tienes para buscar otra opción?" };
  const other = effective(alt, qty);
  return {
    code: alt.code,
    text:
      details +
      less +
      "\nOtra opción es " +
      label(alt) +
      " · " +
      qty +
      " × " +
      money(other) +
      " = " +
      money(other * qty) +
      ". Ahorras " +
      money((cents - other) * qty) +
      ".\n¿Prefieres 1, el original, o 2, la alternativa?",
  };
}

// Require an explicit range in the published specifications. A matching
// capacity alone is never a promise about write speed or endurance.
export function memoryRange(spec: string) {
  const text = words(spec);
  if (
    !/\bincluye\b/.test(text) ||
    /\bincluye\b.*\b(?:memoria|micro ?sd|tarjeta)\b/.test(text) ||
    /\b(?:no admite|no soporta|no compatible|solo interna|requiere clase|uhs|clase \d+)\b/.test(text)
  )
    return;
  const m = /\balmacenamiento (?:tarjeta )?micro ?sd (?:de )?(\d{1,4}) (?:gb )?(?:a|hasta) (\d{1,4}) gb\b/.exec(
    text,
  );
  if (m && +m[1] > 0 && +m[1] <= +m[2]) return { min: +m[1], max: +m[2] };
}
export async function memoryOption(tx: Tx, code: string) {
  const base = await tx.product.findFirst({
    where: { ...eligible, code, digitalProfile: { is: { status: "PUBLICADA" } } },
    select: fields,
  });
  if (!base || !safe(base) || !/\bcamara\b/.test(words(base.name))) return;
  const range = memoryRange(base.technicalSpecs ?? "");
  if (!range) return;
  const cards = await tx.product.findMany({
    where: { ...eligible, name: { contains: "micro", mode: "insensitive" } },
    select: fields,
    orderBy: { unitPrice: "asc" },
    take: 100,
  });
  const found = cards.find((p) => {
    const name = words(getPublicProductName(p.name));
    const gb = /^memoria micro ?sd(?:hc|xc)? (?:de )?(\d+) ?gb\b/.exec(name);
    return (
      safe(p) &&
      gb &&
      +gb[1] >= range.min &&
      +gb[1] <= range.max &&
      !/\b(?:lector|adaptador|combo|kit)\b/.test(name)
    );
  });
  if (!found) return;
  return {
    code: found.code,
    text:
      code +
      " admite microSD de " +
      range.min +
      " a " +
      range.max +
      " GB. Opción aparte por capacidad, " +
      label(found) +
      " a " +
      money(effective(found, 1)) +
      ". Falta verificar la velocidad para grabación. ¿Quieres revisar esa opción?",
  };
}
