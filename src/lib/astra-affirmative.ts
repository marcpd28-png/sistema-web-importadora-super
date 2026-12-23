import type { Prisma } from "@prisma/client";
import {
  planCart,
  type Answer,
  type Cart,
  type DirectChannel,
} from "./astra-chat-cart";
import { salesGuard } from "./astra-eligibility";
import { words } from "./astra-policy";
import { isAdultAssistantProduct } from "./shop-assistant";
import { buildSellableProductWhere } from "./store-shared";

// Only a complete affirmative turn. Never strip a negative, a payment reference
// or a second instruction to obtain a match.
export function affirmative(text: string) {
  if (text.length > 70 || /[?¿@$/<>]/.test(text)) return false;
  return (
    /^(?:(?:ok|ya) )?(?:s+i+|si si|si claro|claro que si|claro|asi es|de acuerdo|dale|correcto|por supuesto)(?: por favor| porfa| por fa| gracias)?$/.test(
      words(text).replace(/^s+i+\b/, "si"),
    ) || /^(?:👍|✅)️?$/.test(text.trim())
  );
}

const cameraQuestion =
  "¿Qué necesitas de la cámara? Responde con el número.\n1. Grabar sin internet\n2. Ver la cámara a distancia\n3. Ambas funciones";
const ask = (text: string, cart: Cart): Answer => ({
  kind: "ask",
  text,
  cart: { ...cart, asking: true },
});
export function cameraChoice(text: string) {
  const q = words(text);
  if (
    /^(?:1|la primera|sin internet|sin conexion|grabar sin (?:internet|conexion))$/.test(
      q,
    )
  )
    return "offline";
  if (
    /^(?:2|la segunda|a distancia|ver(?:la| la camara)? a distancia|desde mi celular)$/.test(
      q,
    )
  )
    return "remote";
  if (/^(?:3|las dos|ambas|ambas funciones|los dos|1 y 2)$/.test(q))
    return "both";
}

async function alternative(
  tx: Prisma.TransactionClient,
  channel: DirectChannel | "WEB",
  number: string,
  kind: "watch" | "remote" | "offline" | "both",
  policy?: import("./astra-policy").Policy,
) {
  const rows = await tx.product.findMany({
    where: {
      AND: [buildSellableProductWhere(), salesGuard],
      stockUnits: { gt: 0 },
      unitPrice: { gt: 1 },
      OR: (kind === "watch"
        ? ["smart watch", "smartwatch", "reloj inteligente"]
        : ["camara de seguridad", "cámara de seguridad", "camara de vigilancia"]
      ).map((s) => ({ name: { contains: s, mode: "insensitive" as const } })),
    },
    select: {
      name: true,
      code: true,
      technicalSpecs: true,
      brand: true,
      category: true,
    },
    orderBy: [{ stockUnits: "desc" }, { code: "asc" }],
    take: 300,
  });
  for (const row of rows) {
    const name = words(row.name),
      spec = words(row.technicalSpecs ?? "");
    if (
      isAdultAssistantProduct(row) ||
      !/^[A-Z0-9-]{2,36}$/.test(row.code) ||
      /\b(?:correa|mica|protector|cargador|repuesto|soporte|funda|accesorio|cable)\b/.test(
        name,
      )
    )
      continue;
    if (kind === "watch") {
      if (
        !/\b(?:smart ?watch|reloj inteligente)\b/.test(name) ||
        !/\b(?:negro|negra|black)\b/.test(name)
      )
        continue;
    } else {
      const remote =
        /\b(?:acceso remoto|monitoreo remoto|visualizacion remota)\b/.test(
          spec,
        );
      const offline =
        /\b(?:graba|grabacion|grabar) sin (?:conexion a )?internet\b/.test(
          spec,
        );
      if (
        /\b(?:no|sin acceso remoto|sin monitoreo remoto|requiere internet)\b/.test(
          spec,
        ) ||
        (kind !== "offline" && !remote) ||
        (kind !== "remote" && !offline)
      )
        continue;
    }
    const offer = await planCart(
      tx,
      channel,
      "precio de " + row.code.replaceAll("-", " "),
      number,
      {}, [], policy,
    );
    if (
      offer?.kind !== "ask" ||
      offer.cart.choices?.length !== 1 ||
      offer.cart.choices[0] !== row.code ||
      !offer.text.includes("(" + row.code + ")") ||
      !offer.text.includes("S/") ||
      offer.cart.webOrder
    )
      continue;
    const intro =
      kind === "watch"
        ? "Como alternativa en negro, te muestro otro modelo de reloj."
        : kind === "remote"
          ? "Este modelo indica acceso remoto."
          : kind === "offline"
            ? "Este modelo indica grabación sin internet."
            : "Este modelo indica grabación sin internet y acceso remoto.";
    return ask(intro + "\n" + offer.text, offer.cart);
  }
  if (kind === "watch")
    return ask(
      "No encontré otro reloj inteligente en negro con stock confirmado. ¿Te sirve otro color?",
      {},
    );
  return ask(
    "No encontré una cámara disponible cuya ficha confirme " +
      (kind === "both"
        ? "ambas funciones"
        : kind === "offline"
          ? "grabación sin internet"
          : "acceso remoto") +
      ". ¿Quieres que una asesora lo verifique?",
    {},
  );
}

export async function continueNegotiation(
  tx: Prisma.TransactionClient,
  channel: DirectChannel | "WEB",
  raw: string,
  number: string,
  prior: Cart,
  previousText: string,
  policy?: import("./astra-policy").Policy,
): Promise<Answer | undefined> {
  const yes = affirmative(raw);
  const qty =
    /^s[ií]+[,! ]+([1-9]\d{0,3})(?: (?:uds?|unidades?|piezas?))?(?: por favor)?[.!]?$/i.exec(
      raw.trim(),
    );
  if (
    qty &&
    prior.choices?.length === 1 &&
    !prior.webOrder &&
    !prior.cameraChoice &&
    (/\bcuantas (?:unidades|piezas)\b/.test(words(previousText)) || (prior.proposedQty===1 && /\bte preparo una unidad de /.test(words(previousText))))
  )
    return planCart(tx, channel, qty[1] + " unidades", number, prior, [], policy);
  if (prior.cameraChoice) {
    const choice = cameraChoice(raw);
    if (choice) return alternative(tx, channel, number, choice, policy);
    if (yes) return ask(cameraQuestion, prior);
  }
  if (!yes && !(prior.proposedQty && !/[?¿]/.test(raw) && /^(?:si )?(?:preparalo|preparala|me lo llevo|me la llevo|lo quiero|quiero uno|quiero una|dame uno|dame una)$/.test(words(raw)))) return;
  const previous = words(previousText);
  if(!prior.webOrder && /quieres que una asesora (?:lo verifique|revise otras opciones)$/.test(previous))
    return {kind:"technical",text:"Le paso tu consulta a una asesora para que verifique esa característica en este chat.",cart:{}};
  if(prior.proposedQty && prior.choices?.length===1 && !prior.webOrder &&
      /\bte preparo (?:una unidad|\d+ unidades) de /.test(previous)){
    const single=/^(?:si )?(?:quiero|dame) (?:uno|una)$/.test(words(raw));
    return planCart(tx,channel,(single?1:prior.proposedQty)+" unidades",number,prior, [], policy);
  }
  if (
    !prior.webOrder &&
    /grabar en un lugar sin conexion o ver la camara a distancia$/.test(
      previous,
    )
  )
    return ask(cameraQuestion, { cameraChoice: true });
  if (
    !prior.webOrder &&
    /\b(?:smartwatch|smart watch|reloj inteligente)\b.*\bnegro\b/.test(
      previous,
    ) &&
    /\bte sirve un modelo similar en negro\b/.test(previous)
  )
    return alternative(tx, channel, number, "watch", policy);
  if (prior.webOrder)
    return planCart(tx, channel, "me interesa", number, prior, [], policy);
  const choices = prior.choices ?? [];
  if (choices.length > 1) {
    const action = prior.detailChoice
      ? "ver las características"
      : "seguir con la cotización";
    return ask(
      "¿De cuál modelo? Para " +
        action +
        ", responde con el número.\n" +
        choices.map((c, i) => i + 1 + ". " + c).join("\n"),
      prior,
    );
  }
  if (choices.length === 1) {
    const code = choices[0];
    if (
      /\b(?:te (?:envio|muestro|mando)|quieres ver) (?:una |la )?foto\b/.test(
        previous,
      )
    )
      return planCart(tx, channel, "manda la foto", number, prior, [], policy);
    if (
      /\b(?:quieres|te muestro|te envio) (?:ver )?(?:las |sus )?(?:caracteristicas|especificaciones)\b/.test(
        previous,
      )
    )
      return planCart(tx, channel, "características", number, prior, [], policy);
    if (
      /\b(?:aspas abiertas o protegidas|techo pared o pedestal)\b/.test(
        previous,
      )
    )
      return ask(
        "Para " + code + ", ¿prefieres aspas abiertas o protegidas?",
        prior,
      );
    if (
      /\b(?:asesora|asesor|otro modelo|otra opcion|alternativa)\b/.test(
        previous,
      )
    )
      return;
    return ask(
      "Para " +
        code +
        ", dime la cantidad que deseas y te calculo el total. ¿Cuántas unidades necesitas?",
      prior,
    );
  }
}
