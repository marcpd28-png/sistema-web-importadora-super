export const wholesaleRule =
  "El precio mayorista aplica desde 3 unidades del mismo modelo y código. No se pueden combinar productos distintos.";

// Callers supply normalized Spanish. Only match complete service questions.
// Leave named products, order changes, complaints and payments to their own flows.
const wholesale = /\b(?:mayoristas?|(?:al )?(?:por|x) ?mayor|al mayor|mayoreo|precio de mayor)\b/;

export function wholesaleQuestion(q: string) {
  if (!wholesale.test(q)) return false;
  const request = q.replace(wholesale, "mayorista")
    .replace(/^(?:y |una consulta )/, "")
    .replace(/^(?:quiero|quisiera|deseo)(?: saber)? /, "")
    .replace(/^(?:como (?:puedo )?(?:comprar|compro)|comprar|venden|venta|tienen|hay|cual es|cuales son|que es|como (?:es|funciona)|(?:a )?cuanto (?:es|esta|cuesta|sale|vale)|a como) /, "");
  return /^(?:(?:el|los|su|sus) )?(?:precios? (?:de )?)?mayorista(?: cuanto (?:esta|cuesta|sale|vale))?$/.test(request);
}

const minimumWords = /^(?:cuantas?|cuantos|cantidad|minim[oa]|a?partir|desde|iguales|mism[oa]s?|distint[oa]s?|diferentes|variad[oa]s?|surtid[oa]s?|combinar|mezclar|sumar)$/;
const productWords = /^(?:precios?|venta|compra|productos?|unidades|piezas|articulos?|modelos?|tipos?|codigos?|otr[oa]s?|uno|dos|tres|\d{1,3})$/;
const questionWords = /^(?:a|al|con|de|del|para|por|en|el|la|las|los|un|una|me|se|si|y|o|que|cual|cuanto|como|es|son|ser|sea|serian|aplican?|dan|hacen|venden|pued[oe]n?|tengo|tienen|debo|deben|necesito|necesitan|hay|quiero|quisiera|saber|comprar|compro|llevar|llevo|obtener|tener)$/;

export function wholesaleMinimumQuestion(q: string) {
  if (!wholesale.test(q)) return false;
  const words = q.replace(wholesale, " ").trim().split(/\s+/);
  const asksThreshold = /\b(?:si|para|aplica|es|tengo que|debo)\b/.test(q) && /\b(?:dos|tres|\d{1,3})\b/.test(q);
  return (asksThreshold || words.some(word => minimumWords.test(word))) &&
    words.every(word => minimumWords.test(word) || productWords.test(word) || questionWords.test(word));
}

export function wholesaleInquiry(message: string) {
  const q = message.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/^(?:hola |buenos dias |buenas tardes |buenas noches |buenas |por favor )+/, "")
    .replace(/ (?:por favor|porfa|gracias)$/, "");
  if (!wholesale.test(q) || /\b(?:no quiero|asesor[a]?|humano|reclamo|pague|comprobante|devolucion|reembolso|estafa|descuento|negociar)\b/.test(q)) return;
  if (wholesaleMinimumQuestion(q)) return "minimum";
  return wholesaleQuestion(q) ? "general" : "product";
}
