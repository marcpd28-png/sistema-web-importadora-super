import type { Prisma } from "@prisma/client";
import { affirmative } from "./astra-affirmative";
import {
  planCart,
  type Cart,
  type Answer,
  type DirectChannel,
} from "./astra-chat-cart";
import { words } from "./astra-policy";
import { salesGuard } from "./astra-eligibility";
import { buildSellableProductWhere } from "./store-shared";

export function technicalIntent(
  previous: string,
  texts: string[],
): Cart["technicalChoice"] {
  const prior = words(previous);
  if (
    texts.length === 1 &&
    affirmative(texts[0]) &&
    /\b3k3200\b/.test(prior) &&
    /\bsalida de 3200 w\b/.test(prior)
  )
    return "power";
  if (
    !/transmitir desde un celular o una computadora$/.test(prior) ||
    !texts.length ||
    texts.length > 3
  )
    return;
  const parts = texts.map(words);
  if (
    parts.every(
      (s) =>
        /^(?:(?:pero )?mas adelante )?(?:voy a (?:poner |transmitir )?)?(?:desde |con |en )?(?:un |una |mi )?(?:telefono|celular|computadora|laptop|pc)(?: tambien| tambn)?$/.test(
          s,
        ) || s === "voy a transmitir",
    ) &&
    parts.some((s) => /\b(telefono|celular)\b/.test(s))
  )
    return "connector";
}

const ask = (
  text: string,
  technicalChoice?: Cart["technicalChoice"],
): Answer => ({ kind: "ask", text, cart: { asking: true, technicalChoice } });
export async function technicalReply(
  tx: Prisma.TransactionClient,
  channel: DirectChannel,
  number: string,
  previous: string,
  texts: string[],
  cart: Cart,
): Promise<Answer | undefined> {
  if (cart.webOrder || cart.box || !texts.length) return;
  const step = cart.technicalChoice ?? technicalIntent(previous, texts);
  if (!step) return;
  const q = words(texts.join(" "));
  const power = step === "power";
  if (!cart.technicalChoice || affirmative(texts.join(" ")))
    return power
      ? ask(
          "Para cotizarte el equipo correcto, elige una opción.\n1. Estación 3K3200 de 3000 W\n2. Necesito una salida de 3200 W",
          "power",
        )
      : ask(
          "Para transmitir desde tu celular, ¿qué conexión tiene?\n1. USB-C\n2. Lightning (iPhone)\n3. Otra o no sé\nPara usarlo también en computadora hay que verificar la compatibilidad.",
          "connector",
        );
  if (power && /^(?:2|3200 w|3200 vatios|la segunda)$/.test(q))
    return ask(
      "La 3K3200 entrega 3000 W. No puedo ofrecerla como equipo de 3200 W. ¿Qué equipo quieres alimentar y qué potencia continua requiere?",
    );
  if (!power && /^(?:3|otra|no se|la tercera)$/.test(q))
    return ask(
      "¿Cuál es la marca y el modelo del celular? Así podemos revisar el conector antes de cotizar.",
      step,
    );
  const usb = /^(?:1|usb c|tipo c|la primera)$/.test(q);
  if (
    power
      ? !/^(?:1|3k3200|la primera)$/.test(q)
      : !usb && !/^(?:2|lightning|la segunda)$/.test(q)
  )
    return;
  const code = power ? "CP589" : usb ? "N1127" : "N2040";
  const row = await tx.product.findFirst({
    where: {
      AND: [buildSellableProductWhere(), salesGuard],
      code,
      unitPrice: { gt: 1 },
      stockUnits: { gt: 0 },
    },
    select: { name: true, technicalSpecs: true },
  });
  const spec = words(row?.technicalSpecs ?? "");
  const name = words(row?.name ?? "");
  if (
    !row ||
    !(power
      ? /\b3k3200 3000w\b/.test(name)
      : /\bmicrofono\b/.test(name) &&
        (usb
          ? spec.includes("receptor usb c para celular")
          : spec.includes("lightning")))
  )
    return ask(
      "No tengo un modelo disponible con esa característica verificada. ¿Qué otro modelo te interesa?",
    );
  const offer = await planCart(tx, channel, "precio de " + code, number);
  if (
    offer?.kind !== "ask" ||
    offer.cart.choices?.[0] !== code ||
    !offer.text.includes("(" + code + ")")
  )
    return;
  if (!power)
    offer.text =
      "Opción de micrófono para celular con " +
      (usb ? "USB-C" : "Lightning") +
      ". No tengo confirmado el uso para canto ni con tu computadora.\n" +
      offer.text;
  return offer;
}
