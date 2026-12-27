const mondayToSaturday = "de 8:00 a. m. a 7:00 p. m.";
const sunday = "de 8:00 a. m. a 8:00 p. m.";

export const DEFAULT_STORE_HOURS = `De lunes a sábado ${mondayToSaturday} y los domingos ${sunday}`;

/** Both assistants pass lowercase text without accents or punctuation. */
export function isStoreHoursQuestion(text: string) {
  if (/\b(?:garantias?|envios?|entregas?|delivery|despachos?|repartos?|pedidos?|pagos?|agencia|shalom|llega|llegan)\b/.test(text)) return false;
  if (/\b(?:horarios?|(?:a|hasta|desde) (?:que|q) hora[s]?|hora (?:de (?:apertura|cierre)|atienden|abren|cierran)|que dias? (?:abren|atienden))\b/.test(text)) return true;
  if (/^(?:y )?(?:(?:el|los|este) )?(?:lunes|martes|miercoles|jueves|viernes|sabados?|domingos?)(?: tambien)?$/.test(text)) return true;
  const mentionsDayOrStore = /\b(?:tienda|local|hoy|manana|lunes|martes|miercoles|jueves|viernes|sabados?|domingos?|fin de semana|todos los dias)\b/.test(text);
  if (mentionsDayOrStore && /\b(?:atienden?|atencion|trabajan?|abren?|cierran?|abiert[oa]s?|cerrad[oa]s?)\b/.test(text)) return true;
  return /^(?:hola )?(?:abren|cierran|estan abiertos|hasta cuando atienden)$/.test(text);
}

export function storeHoursAnswer(text: string, hours: string) {
  // An administrator can replace the schedule. Never mix a custom value with default hours.
  if (hours !== DEFAULT_STORE_HOURS) return hours;
  if (/\bdomingos?\b/.test(text)) {
    return `Los domingos atendemos ${sunday} De lunes a sábado atendemos ${mondayToSaturday}`;
  }
  return `Atendemos ${hours.charAt(0).toLowerCase()}${hours.slice(1)}`;
}
