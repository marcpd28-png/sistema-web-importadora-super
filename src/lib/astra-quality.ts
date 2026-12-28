import { words } from "./astra-policy";
import {priceRequest,tradeOffer,windowMs} from "./astra-sales-context";
import {companionShopping,recentCompanion} from "./astra-catalog-context";
import {colorReply} from "./astra-quote-context";
import {isAdultAssistantProduct, isAdultIntent} from "./shop-assistant";

export type QualityTurn = {
  imageId?: string;
  id: string;
  createdAt: Date;
  content: string;
  role: "customer" | "bot" | "agent";
};
export const qualityLabels = {
  context: "Contexto perdido",
  product: "Producto distinto",
  sale: "Venta en riesgo",
};
type Signal = { category: keyof typeof qualityLabels; reason: string };
const minute = 60000;
const inquiry =
  /\b(precios?|presios?|preciox|cuanto (vale|esta|cuesta|sale)|stock|disponibles?|cotiza(me|cion)?|me interesa|por mayor)\b/;
export const waitForReply = 15 * minute;
const purchase =
  /\b(lo quiero|quiero (comprar|pedir|hacer (el |un )?pedido|llevar|pagar|reservar)|como (compro|pago|hago (el |mi |un )?pedido)|me (lo |la )?llevo|pasame (el )?qr|donde (pago|deposito)|confirmo (mi |el )?pedido|separame|mandame (el )?qr)\b/;
const negative =
  /\b(no quiero|ya no|no lo quiero|no gracias|no me interesa|cancelar|cancela|no insistas|no me escribas)\b/;
const alternative =
  /\b(alternativas?|similar(es)?|agotad[oa]|sin stock|no (hay|tengo|tenemos|disponible)|en su lugar|otras? opciones?|no (lo |la )?encontr[eao]|reemplazo|compatible|accesorios?|en vez de)\b/;
const price = /(?:s\/\.?\s*\d|soles\b|por unidad|disponibles?\b)/i;
const reset =
  /\b(que producto (buscas|quieres|deseas|necesitas|te interesa)|en que (te |le )?(puedo |podemos )?ayud(ar|o)|cual es el (producto|modelo)|que (modelo|articulo) buscas)\b/;
const families = [
  "robot",
  "ventilador",
  "parlante",
  "tablet",
  "proyector",
  "televisor",
  "licuadora",
  "audifono",
  "impresora",
  "microfono",
  "masajeador",
  "reloj",
  "camara",
  "freidora",
  "laptop",
  "monitor",
  "aspiradora",
  "teclado",
  "plancha",
  "hervidor",
  "cafetera",
  "cargador",
];
const family = (s: string) =>
  families.filter((f) => new RegExp("\\b" + f + "(?:s|es)?\\b").test(s));

// These are recorded processing stages, never evidence of a read receipt.
export function deliveryStage(draft?:string, dispatch?:string, sale?:string) {
  if(sale==="unknown") return "Envío comercial incierto. Comprueba el chat antes de reenviar.";
  if(sale==="accepted") return "Respuesta comercial registrada. Comprueba la recepción en el chat.";
  if(dispatch==="sent") return "Envío registrado. Comprueba la recepción en el chat.";
  if(dispatch==="unknown") return "Entrega incierta. Comprueba el chat antes de reenviar.";
  if(draft?.startsWith("manual-")) return "Borrador privado de la asesora. Sin envío automático.";
  if(dispatch==="review") return "La verificación detuvo el envío. Revisa el último mensaje.";
  if(dispatch==="deferred") return "El envío quedó aplazado.";
  if(dispatch) return "Hay un intento de envío sin confirmación.";
  if(draft==="checkout") return "Revisado por el flujo de ventas. Sin envío confirmado.";
  if(draft==="ready") return "Hay un borrador preparado sin envío registrado.";
  if(draft==="paused") return "El canal o la automatización estaba en pausa.";
  if(draft==="review") return "La respuesta requiere revisión de una asesora.";
  if(draft==="failed") return "Falló la preparación de la respuesta.";
  if(draft==="stale") return "El turno cambió o venció. Comprueba el mensaje más reciente.";
  return draft ? "La preparación sigue pendiente." : "Sin registro disponible. Los borradores vencen a las 24 horas.";
}
export function tokens(s: string) {
  return [
    ...new Set(
      s
        .toUpperCase()
        .match(/\b[A-Z0-9]+(?:-[A-Z0-9]+)*\b/g)
        ?.filter(
          (t) =>
            t.length >= 3 && t.length <= 32 && /[A-Z]/.test(t) && /\d/.test(t),
        ) ?? [],
    ),
  ];
}

// Chronological, within a single channel and conversation. Store explanations only.
export function assess(
  turns: QualityTurn[],
  id: string,
  catalog: Set<string>,
  now: number,
  ordered: boolean,
): Signal | "wait" | "inquiry" | "quote" | null {
  const i = turns.findIndex((t) => t.id === id);
  const input = turns[i];
  if (!input || input.role !== "customer") return null;
  const q = words(input.content);
  if(tradeOffer(input.content) || /^cotizacion cotw \d+ registrada en el erp$/.test(q))return null;
  const after = turns.slice(i + 1);
  const previous = turns
    .slice(0, i)
    .reverse()
    .find((t) => t.role !== "customer");
  const prev =
    previous?.role === "bot" &&
    +input.createdAt - +previous.createdAt < 86400000
      ? previous.content
      : "";
  if (
    prev &&
    /\b(no (es|era) (ese|esa|el que|la que)|otro producto me (mandaste|enviaste)|me mandaste (otro|otra)|producto equivocado)\b/.test(
      q,
    )
  )
    return {
      category: "product",
      reason:
        "El cliente indicó que el producto mostrado era otro. Confirma modelo y variante.",
    };
  if (
    prev &&
    /\b(ya te dije|ya le dije|ya te envie|ya te pase|eso ya te lo dije|no me entendiste|ya te respondi)\b/.test(
      q,
    )
  )
    return {
      category: "context",
      reason:
        "El cliente señaló que ya había dado la información. Revisa los mensajes anteriores.",
    };
  if (!q || negative.test(q)) return null;
  const buying =
    purchase.test(q) &&
    !/\b(ya pague|comprobante|devolucion|garantia|cambio|reclamo|ya deposite)\b/.test(
      q,
    );
  const reply = after[0];
  if (!reply || reply.role === "customer") {
    if (
      (!buying && !inquiry.test(q)) ||
      /\b(reclamo|cambio|garantia|devolucion|ya pague|comprobante|no disponible|sin stock|posventa)\b/.test(
        q,
      ) ||
      ordered ||
      after.some(
        (t) =>
          t.role !== "customer" ||
          negative.test(words(t.content)) ||
          purchase.test(words(t.content)) ||
          (!buying && inquiry.test(words(t.content))),
      )
    )
      return null;
    if (!buying)
      return now - +input.createdAt < 30 * minute
        ? "inquiry"
        : {
            category: "sale",
            reason:
              "Consulta comercial sin respuesta registrada tras 30 minutos. Revisa el precio, la disponibilidad o la cotización solicitada.",
          };
    return now - +input.createdAt < waitForReply
      ? "wait"
      : {
          category: "sale",
          reason:
            "Intención de compra sin respuesta registrada tras 15 minutos. Comprueba si sigue pendiente.",
        };
  }
  if (reply.role !== "bot" || +reply.createdAt - +input.createdAt > 86400000)
    return null;
  const end = after.findIndex((t) => t.role !== "bot");
  const answer = after
    .slice(0, end < 0 ? undefined : end)
    .map((t) => t.content)
    .join(" ");
  const a = words(answer);
  const codes = (s: string) => tokens(s).filter((t) => catalog.has(t));
  const wanted = codes(input.content),
    offered = codes(answer);
  if (price.test(answer) && isAdultAssistantProduct({name:answer,brand:null,category:null}) && !isAdultIntent(q) && !isAdultIntent(prev))
    return {category:"product",reason:"Se cotizó un artículo íntimo sin una solicitud explícita. Revisa el producto y sus fotos."};
  if (prev && colorReply(q) && price.test(answer) && !alternative.test(a)) {
    const before=family(words(prev)), afterColor=family(a);
    if(before.length===1 && afterColor.length && !afterColor.includes(before[0]) &&
       !offered.some(code=>codes(prev).includes(code)))
      return {category:"product",reason:"El cliente precisó el color y la cotización cambió de producto. Revisa el modelo anterior."};
  }
  const askingPrice=priceRequest(q)==="precio";
  const named=companionShopping(q)?.model || (askingPrice && recentCompanion(
    turns.slice(Math.max(0,i-8),i).filter(t=>+input.createdAt- +t.createdAt<windowMs)
      .map(t=>({role:t.role==="customer"?"user":t.role==="bot"?"assistant":"stop",text:t.content}))));
  if(named && !price.test(answer) && !alternative.test(a) &&
     /\b(?:buscas un producto|que producto buscas|me compartes el nombre|que producto y cuantas unidades)\b/.test(a))
    return {category:"context",reason:"El cliente ya indicó un modelo de robot y Superbot volvió a preguntarle qué producto buscaba."};
  const from = named ? ["robot"] : family(q),
    to = family(a);
  const mentioned = turns[i-2];
  if (prev && mentioned?.role==="customer" && +input.createdAt- +mentioned.createdAt<=180000 &&
      family(words(mentioned.content)).length===1 && askingPrice &&
      /\b(?:buscas un producto|que producto buscas|que producto y cuantas unidades)\b/.test(a) &&
      !price.test(answer) && !alternative.test(a)) {
    return {category:"context",reason:"El cliente pidió precios después de indicar el producto y Superbot volvió a preguntar qué buscaba."};
  }
  if (
    prev &&
    q.length >= 5 &&
    inquiry.test(q) &&
    !price.test(answer) &&
    words(prev) === a &&
    turns[i - 2]?.role === "customer" &&
    words(turns[i - 2].content) === q &&
    !alternative.test(a) &&
    !/\b(asesora|deriv|horario|comprobante)\b/.test(a)
  )
    return {
      category: "context",
      reason:
        "Se repitió la consulta comercial y Superbot devolvió la misma respuesta sin precio. Comprueba si quedó una duda pendiente.",
    };
  if (
    price.test(answer) &&
    !alternative.test(q + " " + a) &&
    !/\b(soporte|funda|cable|control|repuesto|estuche|para mi|pack|combo)\b/.test(
      q + " " + a,
    )
  ) {
    if (wanted.length === 1 && offered.length && !offered.includes(wanted[0]))
      return {
        category: "product",
        reason:
          "El cliente pidió " +
          wanted[0] +
          " y la cotización menciona " +
          offered[0] +
          ". Verifica si corresponde al modelo solicitado.",
      };
    if (
      from.length === 1 &&
      to.length &&
      !to.includes(from[0]) &&
      !wanted.some((c) => offered.includes(c))
    )
      return {
        category: "product",
        reason:
          "Se consultó por " +
          from[0] +
          " y se cotizó " +
          to[0] +
          ". Revisa si se solicitó una alternativa.",
      };
  }
  if (
    reset.test(a) &&
    !price.test(answer) &&
    !alternative.test(a) &&
    (wanted.length === 1 ||
      (prev &&
        price.test(prev) &&
        codes(prev).length === 1 &&
        /^(si|si por favor|ese|esa|lo quiero|cuanto cuesta|precio|lo llevo|quiero \d+)$/.test(
          q,
        )))
  )
    return {
      category: "context",
      reason:
        "Superbot volvió a preguntar por el producto cuando ya había un código o una cotización de un solo modelo.",
    };
  if (
    buying &&
    !ordered &&
    (reset.test(a) || /\bcatalogo\b/.test(a)) &&
    !/\b(pedido|cantidad|recojo|envio|pago|comprar|carrito|asesora|unidades|confirmas|distrito)\b/.test(
      a,
    ) &&
    !price.test(answer)
  )
    return {
      category: "sale",
      reason:
        "El cliente quería comprar y recibió una respuesta general sin un paso para concretar el pedido.",
    };
  if (
    !ordered &&
    end < 0 &&
    (buying || /\b(precios?|cuanto cuesta|cotizame|cuanto esta)\b/.test(q)) &&
    price.test(answer) &&
    offered.length &&
    !/[?¿]/.test(answer) &&
    !/\b(elige|escribeme|responde|indicame|confirma|pedido|comprar|carrito|asesora|envia|dime|selecciona|avisa|contacta|reservar|pagar)\b/.test(
      a,
    )
  ) {
    return now - +input.createdAt < 60 * minute
      ? "quote"
      : {
          category: "sale",
          reason:
            "Cotización sin pregunta de cierre ni respuesta del cliente al revisar la consulta tras una hora. Evalúa si corresponde retomar el chat.",
        };
  }
  return null;
}
