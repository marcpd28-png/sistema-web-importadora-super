export const paymentMethods = "Aceptamos pagos directos por Yape y Plin. También puedes pagar por transferencia bancaria.";
export const reportedPayment = "Gracias por avisar. Falta verificar el abono en la cuenta de la tienda. Si ya pagaste, no vuelvas a pagar.";

// Only a complete question about accepted methods. A transfer report,
// dispute, number or payment link must never turn into a payment prompt.
export function asksWallet(raw: string, q: string) {
  if (/[\d@<>$:/]|https?|www\./i.test(raw)) return false;
  return /^(?:acepta[ns]?|reciben?|tienen?|puedo pagar (?:por|con|via)|se puede pagar (?:por|con|via)|puedo usar|aceptan pago (?:por|con)) (?:yape|plin)(?: (?:o|y) (?:yape|plin))?$/.test(q) ||
    /^(?:(?:que |cuales son (?:los |sus )?)?(?:metodos|medios|formas) de pago(?: tienen| aceptan| reciben)?|como (?:puedo |se puede )?pagar)$/.test(q);
}

export function walletReply(receipt?: string) {
  return paymentMethods + (receipt
    ? " Tu pedido " + receipt + " está pendiente. Antes de pagar, espera la confirmación del stock y del total."
    : " ¿Ya tienes un pedido o te ayudo a prepararlo?");
}
