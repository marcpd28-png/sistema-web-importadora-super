import { normalizeRequest } from "./astra-sales-context";
import {behavior} from "./astra-training";
import type {Policy} from "./astra-policy";

export const shippingTerms =
  "Una asesora cotiza el costo del envío según el destino al confirmar tu pedido, antes del pago.";
export const volumeReply =
  "El precio mayorista aplica desde 3 unidades del mismo modelo. ¿Qué producto te interesa? Te doy el precio por unidad y por mayor.";
export const cartonReply =
  "Una asesora te atenderá aquí para cotizar por cajón. ¿Qué modelo y cuántos cajones necesitas?";
export function wholesalePrompt(p?:Policy){
  const mode=behavior(p).wholesale;
  if(mode==="classic")return volumeReply;
  return "El precio mayorista aplica desde 3 unidades del mismo modelo. "+
    (mode==="code"?"¿Me compartes el código, el nombre o una foto del producto?":"¿Qué producto buscas y cuántas unidades necesitas?");
}
export function cartonPrompt(p?:Policy){
  return {classic:cartonReply,short:"Una asesora cotizará por cajón. ¿Qué modelo necesitas?",
    formal:"Una asesora le atenderá para cotizar por cajón. ¿Qué modelo y cuántos cajones desea?"}[behavior(p).carton];
}
export function destinationPrompt(p?:Policy){
  return {classic:"¿En qué ciudad lo recibirías?",district:"¿A qué ciudad y distrito enviamos tu pedido?",agency:"¿En qué ciudad lo recibirías y qué agencia prefieres?"}[behavior(p).destination];
}
const protectedRequest =
  /\b(?:no|garantia|compre|reclamo|llego|dañada|rota|roto|danada|pague|deposito|devolucion|devolver|comprobante|transferi|abono|faltan|falla|demora|seguimiento|estado de mi pedido)\b/;

export function cartonRequest(raw: string) {
  const q = normalizeRequest(raw);
  if (protectedRequest.test(q) || /https?:|@|\d{8}/i.test(raw)) return false;
  if (/^(?:y )?cuantas? (?:unidades|piezas) (?:vienen?|entran?|trae|hay) (?:en )?(?:un |el |por )?cajon(?: y (?:el |su )?precio)?$/.test(q)) return true;
  if (
    /\b(?:cajas?|cajones?|cajon) (?:de |para )?(?:herramientas|dinero|registradora|musical|peruano|plastico|organizadora|almacenamiento|sonido|seguridad|luz|enchufe|carton|repuesto|color|verde|roja|azul|negra|blanca|fuerte|sorpresa)\b/.test(
      q,
    )
  )
    return false;
  if (
    /\b(?:incluye|incluyen|trae|contiene|que viene|que hay|accesorios|contenido|foto|fotos|viene en|empaque)\b/.test(
      q,
    ) &&
    !/\b(?:por|x) (?:cajas?|cajon|cajones)\b/.test(q)
  )
    return false;
  return (
    /\b(?:(?:por |x |en |po |precio (?:de )?(?:la |el |del )?|cotizar |cuanto (?:esta|sale|cuesta|vale) (?:la |el )?)(?: )?(?:cajas?|cajon|cajones)|(?:una?|dos|tres|cuatro|cinco|\d+) (?:cajas?|cajon|cajones)|(?:cajas?|cajon|cajones) (?:complet[ao]s?|cerrad[ao]s?)|(?:quiero|cotizar|venden|comprar|cotizacion de) (?:la |el )?(?:cajas?|cajon|cajones)|cajon(?:es)? (?:a cuanto|precio))\b/.test(
      q,
    ) || /^(?:y )?(?:la |el )?(?:cajas?|cajon|cajones)$/.test(q)
  );
}

export function shippingQuestion(raw: string) {
  const q = normalizeRequest(raw);
  if (protectedRequest.test(q) || !/\b(?:envios?|flete|delivery|despacho|enviar|envian)\b/.test(q))
    return false;
  return /^(?:y )?(?:(?:cuanto|que precio|que costo|a cuanto|cual es|costo|costos|precio|cuanto me)(?: (?:me|el|del|de|de los|los|por|es|esta|sale|vale|cuesta|costaria|cuestan|cobra|cobran|cobrarian|seria|con|para|costo|precio|un|hacer)){0,5} |(?:hacen|hay|realizan|tienen) )?(?:envios?|delivery|flete|despacho|envian|enviar)(?: (?:a|hasta|para|en|cuanto|que|es|a que|gratis|precio|costo|incluido|por|domicilio)\b.*)?$/.test(
    q,
  );
}
