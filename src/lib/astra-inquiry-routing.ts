import { selected } from "./astra-options";
import {cartonRequest,cartonPrompt,shippingQuestion,shippingTerms,wholesalePrompt,wholesaleQuestion,provinceInquiry,provincePrompt,wholesaleCatalog,locationQuestion} from "./astra-commerce";
import {behavior} from "./astra-training";
import { normalizeRequest, protectedInquiry, catalogAnswer, powerUse } from "./astra-sales-context";
import {asksShipping,shippingAnswer} from "./astra-commerce";
import { asksWallet, walletReply } from "./astra-wallet";
import { whatsappContact } from "./super-bot";
import { catalogPortalUrl } from "./web-assistant-shortcuts";
import { photoIntent } from "./astra-photo-request";
import { words, type Evidence, type Policy } from "./astra-policy";

// A business quotation often ends with billing and contact details. Only
// discard that terminal contact block, never accept a payment or repeat it.
export function quotationQuery(raw: string) {
  const q = words(raw);
  if (!/\bcotizacion formal\b/.test(q) || /https?:|@/i.test(raw)) return;
  const request = q.replace(
    /(cotizacion formal) ruc \d{11}(?: (?:wsp|whatsapp|celular) (?:51 )?\d{3} ?\d{3} ?\d{3})?$/,
    "$1",
  );
  if (protectedInquiry(request) || !/\bcotizacion formal$/.test(request)) return;
  return request;
}
export const formalQuote =
  "Para preparar una cotización formal, indica cuántas unidades necesitas de cada modelo y si prefieres recojo o envío. El equipo de ventas debe validar la cotización antes del pago.";

// Closed informational templates. Do not use a broad match on "pedido" or
// "reclamo" to respond to a payment, dispute or a request for an adviser.

import {modelClarification} from "./astra-sales-context";
export function shoppingInquiry(raw: string, policy?: Policy) {
  const text=normalizeRequest(raw);
  if (policy?.training?.behavior?.clarification!=="review" &&
      /^(?:busco un producto|quiero comprar|quiero comprar un producto|deseo comprar)$/.test(text))
    return "¿Qué producto buscas? Puedes decirme para qué lo necesitas o enviarme una foto para ver modelos y precios.";
  if(asksShipping(text))return shippingAnswer(policy);
  if(/^(?:a |en )?que (?:numero|whatsapp) (?:puedo |para )?(?:hacer|realizar) (?:el |mi |un )?pedidos?$/.test(text))
    return whatsappContact.replace("; ", ". ")+"\nTambién puedes pedir por aquí. ¿Qué modelo y cantidad necesitas?";
  if(policy?.interpretNames!==false && policy?.training?.behavior?.clarification!=="review"){
    const ask=powerUse(raw) ?? modelClarification(raw);
    if(ask)return ask;
  }
  const q = normalizeRequest(raw);
  if (asksWallet(raw, q)) return walletReply(undefined,selected(policy,"wallet"));
  if (policy?.catalog !== "advisor" && /^(?:si )?confirmo (?:mi |el )?pedido$/.test(q))
    return "Si ya tienes un pedido, revisa su ficha en el chat del catálogo. Si hay varios, escribe allí «Confirmo mi pedido» y el código que aparece en la ficha. " +
      "Si aún no lo enviaste, elige tus productos y pulsa «Enviar pedido y ver QR» en " + catalogPortalUrl;
  if (!/[@<>$]|https?:|[+−-]\s*\d|\d[.,]\d/.test(raw)) {
    if (/^(?:(?:quiero|quisiera|deseo|necesito|para|como(?: puedo)?) )?(?:hacer|realizar) (?:un |mi )?pedido$/.test(q))
      return selected(policy,"order") ? "¿Qué producto y cuántas unidades deseas? ¿Prefieres recojo en tienda o envío?" : "¿Qué producto y cuántas unidades te interesan? Con una descripción o foto puedo verificar el precio para tu pedido.";
    if (cartonRequest(q)) return cartonPrompt(policy);
    if (/^(?:desde |a partir de |de )?(?:cuantas? (?:unidades |piezas )?(?:es |aplica |para )?(?:el )?(?:precio )?(?:por mayor|mayorista)|(?:a partir de )?que cantidad (?:es |aplica )?(?:el )?(?:por mayor|mayorista))$/.test(q)) return wholesalePrompt(policy);
    const catalog=wholesaleCatalog(q,policy);
    if(catalog)return catalog;
    if(wholesaleQuestion(q))return wholesalePrompt(policy);
    if(locationQuestion(q)&&policy?.location)return policy.location;
    if(provinceInquiry(q))return provincePrompt(q,policy);
    if (shippingQuestion(q) && !/^(?:envio|delivery|envio a domicilio)$/.test(q)) return (policy?.shipping || shippingTerms) + (selected(policy,"shipping") ? " ¿Qué producto, cuántas unidades y a qué ciudad o distrito lo enviamos?" : " ¿Qué producto deseas y en qué distrito o ciudad lo recibirías?");
    if (/^(?:si )?(?:tienen|tienes|venden|hay) (?:el |la )?play$/.test(q))
      return "¿Buscas una consola PlayStation, un juego o un accesorio? ¿Para qué versión?";
  }
}

export function serviceInquiry(raw: string, policy?: Policy) {
  const shopping = shoppingInquiry(raw, policy);
  if (shopping) return shopping;
  const q = normalizeRequest(raw);
  if(/^(?:por (?:whats?app|wasap|wsp) (?:nos podemos comunicar|podemos hablar|podemos coordinar)|(?:nos podemos comunicar|podemos hablar|podemos coordinar) por (?:whats?app|wasap|wsp))$/.test(q))
    return whatsappContact.replace("; ", ". ")+"\nSi prefieres, seguimos por aquí. ¿Cuántas unidades necesitas?";
  // Keep the specialised returns flow, which asks which product the
  // ambiguous name refers to and preserves the original channel.
  if (/\bpower band\b/.test(q)) return;
  const change = /^(?:les )?compre (?:un |una )?(?:cargador(?: de celular)?|parlante|camara|ventilador|audifonos?|producto) (?:y )?(?:quiero|deseo|necesito) (?:un cambio|cambiar(?:lo|la|los|las)?)( catalogo)?$/.exec(q);
  if (change && !protectedInquiry(raw) && !/[@<>$]/.test(raw)) {
    const help = (selected(policy,"change") ? "¿Qué modelo compraste y por qué motivo deseas cambiarlo?" : "¿El cambio es por una falla o buscas otro modelo?") + " Si hay una falla, registra la solicitud en https://tiendavirtualsuper.com/posventa con el comprobante. El cambio requiere evaluación.";
    return help + (change[1] && policy?.catalog !== "advisor" ? "\nPuedes ver los modelos en https://tiendavirtualsuper.com/catalogo" : "");
  }
  // A reported failure after a purchase is a support inquiry even when
  // it contains a model and a quantity. Never turn it into a new offer.
  if (
    /\b(?:compre|compre aqui|les compre|adquiri|me vendieron|mi compra)\b/.test(q) &&
    /\b(?:se dejo de escuchar|dejo de (?:funcionar|sonar|cargar|prender|encender)|no (?:se escucha|se oye|enciende|funciona|carga|prende|suena)|no da (?:sonido|imagen)|vino (?:danado|danada|defectuoso|defectuosa))\b/.test(
      q,
    ) &&
    !protectedInquiry(raw) &&
    !/\b(?:hablar con|asesor\w*|agente|cobro|precio|reclam\w*|devolver|cancel\w*|dinero|cuanto|pagu\w*|banco|abono|deposit\w*|comprar|otra consulta|operador|supervisor)\b/.test(
      q,
    )
  ) {
    const side =
      /\b(?:audifonos?|auriculares?|buds)\b/.test(q) &&
      /\bizquierd[oa]\b/.test(q) &&
      !/\bderech[oa]\b/.test(q)
        ? "Lamento el problema con el audífono izquierdo."
        : "Lamento el problema con tu producto.";
    return (
      side +
      " Registra el caso en https://tiendavirtualsuper.com/posventa con la referencia del comprobante, el modelo y la falla que observaste. Allí podrás seguir el caso. La cobertura se confirma después de verificar la compra y realizar la evaluación técnica."
    );
  }
  if (
    /^(?:como (?:puedo )?contactar (?:con )?|contacto (?:de )?|numero (?:de )?)?(?:el |al |del )?(?:area tecnica|servicio tecnico|soporte tecnico|posventa|reclamos?)(?: (?:o|y) (?:reclamos?|soporte tecnico))?$/.test(
      q,
    )
  )
    return "Para solicitar asistencia técnica, registra el producto y lo que ocurre en https://tiendavirtualsuper.com/posventa\nPara presentar una queja o reclamo, usa https://tiendavirtualsuper.com/libro-reclamaciones";
  if (
    /^(?:(?:me (?:pueden? )?(?:dar|pasar)|tienen|hay|algun|cual es|quisiera|necesito) )?(?:un |su |el )?(?:numero|telefono|whatsapp|wasap)(?: de (?:whatsapp|contacto|ventas))?(?: para (?:hacer |realizar )?(?:mi |un )?pedidos?| de pedidos?)?$/.test(
      q,
    )
  )
    return (
      whatsappContact.replace("; ", ". ") +
      "\nTambién puedes elegir los productos y enviar tu pedido en https://tiendavirtualsuper.com/catalogo"
    );
  if (/^(?:(?:por ?que|como|donde) )?(?:no )?(?:puedo )?(?:ver |veo |encuentro )?(?:las )?novedades$/.test(q))
    return "Puedes revisar los productos disponibles en https://tiendavirtualsuper.com/catalogo. Si no aparecen, abre el enlace en tu navegador y quita los filtros. ¿No carga la página o buscas un producto en particular?";
  return undefined;
}

export function delayedDelivery(raw: string) {
  const q = normalizeRequest(raw);
  return (
    /\b(?:compre|mi compra|mi envio)\b/.test(q) &&
    /\b(?:no (?:me )?(?:llega|llego|ha llegado)|a que hora (?:me )?llegara)\b/.test(q) &&
    !protectedInquiry(raw) &&
    !/\b(?:cancel\w*|abono|banco|reclam\w*|agente|asesor\w*|reintegr\w*|queja|denuncia)\b/.test(q)
  );
}
export const delayReply =
  "Lamento la demora y la atención que recibiste. No tengo una hora de entrega confirmada. Para que el equipo revise el despacho, indica solo la referencia de tu compra en este chat. No compartas datos de pago. También puedes registrar tu caso en https://tiendavirtualsuper.com/libro-reclamaciones";

export function clarification(raw: string, ev: Evidence, p: Policy) {
  const q = normalizeRequest(raw);
  if (
    !p.enabled ||
    !q ||
    protectedInquiry(raw) ||
    ev.medium ||
    ev.resolution ||
    ev.bundle?.expires ||
    /\b(?:asesor\w*|agente|representante|operador\w*|supervisor\w*|reclam\w*|queja\w*|tecnic\w*|cancel\w*|denunci\w*|molest\w*|demora|llega|llego|compre|deposit\w*|pagu\w*|transfer\w*|clave|banco|yape|estafa|garantia|legal|direccion personal|ubicacion en vivo|deuda|factur\w*)\b/.test(
      q,
    ) ||
    p.rules.some((r) => (" " + words(raw) + " ").includes(" " + words(r.phrase) + " "))
  )
    return;
  if (/^(?:ok|listo|muchas gracias|gracias|perfecto|entendido|ok gracias)$/.test(q))
    return "¡Gracias por escribirnos! Si tienes otra consulta, aquí estoy.";
  if (/\bno (?:tengo|se|conozco|recuerdo) (?:el |los |su |sus )?(?:codigos?|modelos?)\b/.test(q))
    return selected(p,"usage") ? "¿Para qué lo necesitas y qué presupuesto tienes en mente?" : "Puedes describirme el producto o contarme para qué lo necesitas. Con eso puedo buscar opciones.";
  if (photoIntent(raw) === "request")
    return selected(p,"photo") ? "Para buscar la foto correcta, ¿puedes describirme el producto o decirme para qué lo necesitas?" : "¿De qué producto te gustaría ver la foto? Con el nombre o código puedo buscar la imagen correcta del catálogo.";
  if (ev.catalogRequested && p.catalog !== "advisor" && !ev.products.length && !ev.bundle)
    return catalogAnswer("catalog",p);
  if (ev.products.length > 1)
    return "Encontré varias opciones. ¿Qué modelo o código te interesa? También puedes enviarme una foto para distinguirlo.";
  if (
    /\b(?:hola+|saludos|buenas|buenos dias|buen dia|buenas noches|informacion|info|consulta|consultar|ayuda)\b/.test(
      q,
    ) &&
    q.split(" ").length < 6
  )
    return "¡Hola! ¿Sobre qué producto o servicio necesitas información? Puedes enviarme el nombre, código o una foto.";
  const mode=behavior(p).clarification;
  if(mode==="review")return;
  const wattage = /^(?:precio (?:del? )?)?ventilador(?: de)? (\d{1,4}) ?w$/.exec(q);
  if(wattage) return "Para confirmar el ventilador de "+wattage[1]+" W, ¿lo buscas de pared, techo o pedestal?";
  if(mode==="photo")return "¿Puedes enviarme una foto o el modelo para identificar el producto?";
  if(mode==="usage")return "¿Qué producto buscas y para qué lo necesitas?";
  if(/\b(?:stock|disponible|agotado|quedan)\b/.test(q))
    return "¿Qué modelo o variante quieres que revise en el inventario? También me sirve una foto.";
  if(/\b(?:precios?|cuanto|cuesta|cotizar|cotizacion)\b/.test(q))
    return "¿Qué producto y cuántas unidades necesitas? Así puedo revisar el precio que te corresponde.";
  if(/\b(?:incluye|trae|viene con|medidas|potencia|diametro|caracteristicas)\b/.test(q))
    return "¿Tienes el modelo o una foto de la caja? Así reviso la ficha correcta.";
  if(/^(?:si|claro|okey|dale|de acuerdo)$/.test(q))
    return "¿Quieres ver otra opción o continuar con una cotización?";
  return p.tone === "formal" ? "¿Busca un producto, desea cotizar o necesita ayuda con el envío?" :
    "¿Buscas un producto, quieres cotizar o necesitas ayuda con el envío?";
}
