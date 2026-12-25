import { words } from "./astra-policy";
import { protectedPhoto } from "./astra-photo-guide";

// Never repeat arbitrary customer content or claim a visual match from text.
// Only use a short, unambiguous subject next to a photo.
export function photoSubjectHint(raw?: string) {
  if (!raw || raw.length > 85 || protectedPhoto(raw)) return;
  const q = words(raw).replace(/^(?:(?:hola|quiero|precio|precios|del|de|busco|un|una|el|la|los|las|tienen) )+/, "")
    .replace(/ (?:por favor|precio|precios)$/, "");
  if (/^(?:lentes|gafas|visor)(?: de)? (?:vr|realidad virtual)$/.test(q))
    return "¿Buscas lentes de realidad virtual para celular o un visor independiente?";
  if (/^(?:robot |robot mascota )?(?:eilik|elik|eilick)$/.test(q))
    return "¿En la caja figura Eilik? Si se ve el modelo, envíame un acercamiento para comprobarlo.";
  if (/^robots?(?: mascotas?| de compania)?(?: con ia)?$/.test(q))
    return "¿Qué modelo de robot aparece en la caja? Con una foto de la etiqueta puedo distinguirlo.";
  if (/^proyector(?:es)?(?: gamer)?(?: con (?:mandos|controles))?$/.test(q))
    return "¿Qué modelo indica la etiqueta del proyector? Así reviso el precio y qué incluye.";
  if (/^ventilador(?:es)?(?: de (?:pared|techo|mesa|pedestal))?$/.test(q))
    return "¿Se alcanza a leer la marca o la potencia del ventilador en la caja?";
  if (/^(?:parlantes?|tablets?|audifonos?|camaras?|relojes|reloj)$/.test(q))
    return "Sobre tu consulta de " + q + ", ¿puedes mostrarme la marca o la etiqueta con el modelo?";
}
