import { customerSpelling } from "./astra-spelling";

export const facebookQuickReplies = {
  Envíos: "Para revisar el envío, indícanos por mensaje privado la ciudad y el distrito de destino.",
  "Por mayor": "¿Cuántas unidades del mismo modelo necesitas? Así podemos revisar el precio por mayor.",
  Disponibilidad: "¿Qué modelo o color te interesa? Te ayudamos a confirmar la disponibilidad.",
};

// Public comments must never disclose customer details or unverified prices.
export function facebookSuggestion(text: string) {
  const q = customerSpelling(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (!q.trim() || /\b(reclamo|estafa|denuncia|devolucion|queja)\b/.test(q)) return "";
  if (/\b(envios?|llega[nr]?|entrega|demora|provincia|delivery)\b/.test(q)) return facebookQuickReplies.Envíos;
  if (/\b(mayor|mayorista|docena|caja)\b/.test(q)) return facebookQuickReplies["Por mayor"];
  if (/\b(precios?|cuanto|costo|vale|cuesta)\b/.test(q))
    return "¡Hola! ¿Cuántas unidades te interesan? Así te confirmamos el precio que corresponde.";
  if (/\b(stock|disponible[s]?|colores?|tienen|hay)\b/.test(q)) return facebookQuickReplies.Disponibilidad;
  return "";
}
