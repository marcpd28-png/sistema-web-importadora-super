import { chatOrderPattern } from "./chat-order-code";
export const paymentMethods = "Aceptamos Yape Empresa, Plin y transferencias a BCP o Interbank.";
export const reportedPayment = "Gracias por avisar. Falta verificar el abono en la cuenta de la tienda. Si ya pagaste, no vuelvas a pagar.";

// Only a complete question about accepted methods. A transfer report,
// dispute, number or payment link must never turn into a payment prompt.
export function asksWallet(raw: string, q: string) {
  if (/[\d@<>$:/]|https?|www\./i.test(raw)) return false;
  if (/^(?:aceptan|reciben|se puede pagar (?:por|con)|puedo pagar (?:por|con)) (?:transferencias? (?:a|por|de) )?(?:bcp|interbank)$/.test(q)) return true;
  return /^(?:acepta[ns]?|reciben?|tienen?|puedo pagar (?:por|con|via)|se puede pagar (?:por|con|via)|puedo usar|aceptan pago (?:por|con)) (?:yape|plin)(?: (?:o|y) (?:yape|plin))?$/.test(q) ||
    /^(?:(?:que |cuales son (?:los |sus )?)?(?:metodos|medios|formas) de pago(?: tienen| aceptan| reciben)?|como (?:puedo |se puede )?pagar)$/.test(q);
}

// A report never changes the amount, payment method or payment state.
// We only keep a method label from this allowlist. Never retain free text here.
export function paymentNotice(raw: string) {
  if (raw.length > 160 || /[?¿@<>$:/]|https?|www\./i.test(raw)) return;
  const receipt = new RegExp("(?:^|\\s)("+chatOrderPattern+")(?=[\\s.,!]|$)","i").exec(raw)?.[1];
  const q = (receipt ? raw.replace(receipt, " ") : raw).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[.,!¡\s]+/g, " ").trim().replace(/^(?:(?:hola|buenas|buenos dias|buenas tardes|buenas noches) )/, "")
    .replace(/ (?:gracias|por favor)$/, "");
  if (/^(?:ya )?(?:te |les )?(?:transferi|(?:hice|realice) (?:la|mi) transferencia) desde (?:el )?(?:bcp|interbank|scotiabank|bbva)(?: (?:al?|hacia) (?:bcp|interbank|bbva))?$/.test(q))
    return {method:"Transferencia",number:receipt?.toUpperCase()};
  const action = /^(?:ya )?(?:te |les )?(yapee|yapie|plinee|plinie|pague|deposite|transferi|hice (?:el|mi) pago|realice (?:el|mi) pago|hice (?:la|mi) transferencia|pago realizado)(?: (?:por|con|via|al|a|en|desde) (?:el )?(yape(?: empresa)?|plin|transferencia|bcp|interbank))?(?: (?:del |el |mi )?pedido)?$/.exec(q);
  if (/^(?:ya )?(?:deposite|(?:hice|realice) (?:un |el |mi )?deposito|(?:te |les )?pague (?:por|con|mediante) deposito)(?: (?:en|a|por|al) (?:el |la |un )?(?:agente|ventanilla|cuenta|bcp|interbank|bbva|banco de la nacion))?$/.test(q))
    return {method:"Depósito",number:receipt?.toUpperCase()};
  if (!action) {
    const extra=/^(?:ya )?(?:le |les |te )?(?:pague|pago realizado|hice el pago|realice el pago|envie el pago|pago efectuado) (?:por |con |via |mediante )?(yape|plin|transferencia(?: bancaria)?)(?: al? (?:bcp|interbank|bbva))?$/.exec(q);
    const verb=/^(?:ya )?(?:le |les |te )?(yapee|yapie|plinee|plinie|transferi)$/.exec(q)?.[1];
    const method=extra?.[1]??verb;
    if(!method)return;
    return {method:method.startsWith("yap")?"Yape":method.startsWith("pli")?"Plin":"Transferencia",number:receipt?.toUpperCase()};
  }
  const method = action[1].startsWith("yap") ? "Yape" : action[1].startsWith("plin") ? "Plin" :
    action[1].includes("transfer")?"Transferencia":null;
  if(method && (action[2]==="bcp"||action[2]==="interbank"))
    return {method,number:receipt?.toUpperCase()};
  const stated = action[2]?.startsWith("yape") ? "Yape" : action[2] === "plin" ? "Plin" :
    action[2] === "bcp" ? "BCP" : action[2] === "interbank" ? "Interbank" :
    action[2] === "transferencia" || action[1].includes("transfer") ? "Transferencia" : null;
  if (method && stated && method !== stated) return;
  return { method: method ?? stated, number: receipt?.toUpperCase() };
}

export function walletReply(receipt?: string,offer=false) {
  return paymentMethods + (receipt
    ? " Tu pedido " + receipt + " está pendiente. Antes de pagar, espera la confirmación del stock y del total."
    : offer ? " Si deseas preparar un pedido, dime el producto y la cantidad." : " ¿Ya tienes un pedido o te ayudo a prepararlo?");
}
