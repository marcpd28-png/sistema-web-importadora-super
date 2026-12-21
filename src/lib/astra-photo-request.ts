import { customerSpelling } from "./astra-spelling";
import { words } from "./astra-policy";

export type PhotoIntent = "request" | "avoid" | "normal";
const nouns = /\b(?:fotos?|fotitos?|fotografias?|imagenes?|imagen)\b/;
const command = /\b(?:reenvia(?:me|las?|melas?)?|reenviar(?:me|las?|melas?)?|reenvias|vuelve a (?:enviar|mandar)(?:me|las?|melas?)?|mandame(?:las?)?|mandas|mandar(?:me)?|enviame(?:las?)?|envias|enviar(?:me)?|muestrame(?:las?)?|muestras|mostrar(?:me)?|pasame(?:las?)?|pasas|pasar(?:me)?|compartes|comparte(?:me)?|ver|quiero|quisiera|necesito|puedo ver|tienes?|tienen|dame|manda|envia)\b/;
const again = /\b(?:otra vez|de nuevo|nuevamente|otra oportunidad|otra ves|una vez mas)\b/;

// A customer's own image, an adviser caption and a reference to earlier
// photos are not consent to send the gallery again.
export function photoIntent(value: string): PhotoIntent {
  const text = words(customerSpelling(value));
  if (/^(?:me puedes? )?(?:ensenar|mostrar)(?:me)? (?:la |una )?foto del producto(?: tal vez me este confundiendo)?$/.test(text)) return "request";
  if (/\b(?:solo (?:el )?texto|sin (?:mas )?(?:fotos?|imagenes|imagen)|no (?:me )?(?:re)?(?:mandes|envies|muestres|pases|quiero|necesito)(?: mas)?(?: las?| esas?| ninguna)? (?:fotos?|imagenes|imagen)|no (?:las?|me las?) (?:reenvies|mandes|envies))\b/.test(text)) return "avoid";
  if (/\b(?:pague|comprobante|pedido|reclamo|devolucion|voucher|transferi|garantia)\b/.test(text)) return "normal";
  if (/\b(camaras? de fotos?|portarretratos?|album de fotos?|marcos? de fotos?)\b/.test(text) &&
      !/\b(fotos?|imagenes) (de|del)\b/.test(text)) return "normal";
  if (!nouns.test(text)) {
    if (/\bno\b/.test(text)) return "normal";
    return /\b(?:reenvia(?:me)?las?|reenviame las?|me las? reenvias|(?:me )?las? (?:puedes? |podrias? )?reenviar|puedes? reenviar(?:me)?las?|reenviar(?:me)? las? que)\b/.test(text) ||
      (again.test(text) && /\b(?:quiero ver|muestrame) las?\b/.test(text)) ||
      (again.test(text) && /\b(?:mandame|enviame|muestrame|pasame)las?\b/.test(text)) ? "request" : "normal";
  }
  if (/\b(?:ya (?:las? )?(?:vi|recibi|tengo|me enviaste|me mandaste)|te (?:envio|mando|pase|mande)|la foto que|las fotos que|de la foto|en la foto|segun la foto)\b/.test(text)
      && !/\b(?:reenvi\w*|mandame|enviame|muestrame)\b/.test(text)) return "normal";
  if (/\bno\b/.test(text) && !/\bno (?:las? )?(?:veo|cargan?|recibi|llegaron)\b/.test(text)) return "normal";
  return command.test(text) || again.test(text) ||
    /^(?:(?:y|hola|por favor|porfa|las?|unas?|mas|otra|otras|todas|sus?) )*(?:fotos?|fotitos?|fotografias?|imagenes|imagen)\b/.test(text)
    ? "request" : "normal";
}

export function photoSubject(value: string) {
  const intent = photoIntent(value);
  if (intent === "normal") return value;
  if (intent === "avoid") return words(customerSpelling(value)).replace(/\b(solo (?:el )?texto|sin (?:mas )?(?:fotos?|imagenes|imagen)|no (?:me )?(?:re)?(?:mandes|envies|muestres|pases|quiero|necesito)(?: mas)?(?: las?| esas?| ninguna)? (?:fotos?|imagenes|imagen))\b/g, "").trim();
  return words(customerSpelling(value))
    .replace(/\b(?:esos|estos|esas|estas|los|las) \d{1,3}(?= (?:modelos|opciones|fotos|imagenes)|$)/g, " ")
    .replace(/\b(?:las |esas )?\d{1,3} (?=fotos|imagenes)/g, "")
    .replace(/\b(otra vez|de nuevo|nuevamente|otra ves|una vez mas|por favor|porfa|vuelve a|volver a|me puedes?|puedes?|podrias?|quisiera ver|quiero ver|puedo ver|me gustaria ver)\b/g, " ")
    .replace(/\b(?:que (?:me )?(?:mostraste|mandaste|enviaste|pasaste|mostro|mando|envio)|solo|solamente|esos|estos|esos mismos|mismos|esas mismas|anteriores|porfavor|porfis)\b/g, " ")
    .replace(new RegExp(command.source, "g"), " ")
    .replace(/\b(?:fotos?|fotitos?|fotografias?|imagenes|imagen|me|las|la|los|el|una|unas|todas|todos|esas?|estas?|sus?|misma|mismas|mas|hola|gracias|porfis|y)\b/g, " ")
    .trim().replace(/\s+/g, " ").replace(/^del?(?: |$)/, "").trim();
}
