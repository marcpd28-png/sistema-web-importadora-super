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
  if (/\b3k3200\b/.test(prior) && powerRequirement(texts.join(" ")))
    return "power";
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

export function powerRequirement(text: string) {
  const q = words(text.replace(/\b3[.,]200\b/g, "3200"));
  return /^(?:2|la segunda|opcion 2|(?:(?:si|quiero|busco|necesito|deseo|una|la|con|de|que tenga) )*(?:(?:salida|potencia)(?: de salida| continua| de pico)? (?:de )?)?3200(?: ?(?:w|watts?|vatios?))?(?: de salida| continuos?| de pico)?(?: por favor)?)$/.test(
    q,
  );
}

export function headsetQuestion(texts: string[]) {
  const parts = texts.map(words);
  return (
    parts.length > 0 &&
    parts.length <= 3 &&
    parts.every(
      (q) =>
        /^(?:(?:mejor|dime|me puedes decir|explicame|quiero saber|por favor) )*(?:como es la funcion de[l]?|como funciona|para que sirve|como se usa) (?:el |un )?(?:microfono (?:de |con )?diadema|microfono de la vincha|microfono de los audifonos)(?: para (?:transmitir|cantar))?$/.test(
          q,
        ) ||
        /^(?:yo )?(?:quiero |voy a )?transmitir (?:desde|con|en) (?:mi |un )?(?:telefono|celular)$/.test(
          q,
        ),
    ) &&
    parts.some((q) => q.includes("microfono"))
  );
}

const brands: Record<string, string> = {
  samsung: "Samsung",
  iphone: "iPhone",
  xiaomi: "Xiaomi",
  redmi: "Redmi",
  motorola: "Motorola",
  huawei: "Huawei",
  oppo: "Oppo",
  honor: "Honor",
  poco: "Poco",
  realme: "Realme",
};
const externalQuestion =
  "¿También te sirve un micrófono externo para celular en lugar de una diadema?";
export function headsetDetails(q: string, cart: Cart): Answer | undefined {
  if (
    q.length > 145 ||
    /\b(?:no|cancelar|asesora?|pago|pague|pedido|devolucion|gracias|precio|reclamo|costo|comprar|quiero dejar)\b/.test(
      q,
    )
  )
    return;
  const brand = q.match(
    /\b(samsung|iphone|xiaomi|redmi|motorola|huawei|oppo|honor|poco|realme)\b/,
  )?.[1];
  const app =
    /\b(?:tik tok|tiktok|facebook|instagram|youtube|twitch|zoom|whatsapp|streamlabs|kick)\b/.test(
      q,
    );
  const model =
    !!(brand || cart.phoneBrand || /\bgalaxy\b/.test(q)) &&
    /\b(?:[a-z]{1,3}\d{1,3}|\d{2,3})[a-z]{0,2}\b/.test(q);
  if (!brand && !app && !model) return;
  // Keep only a catalogued brand and progress flags, never the raw customer text.
  const phoneBrand = brand ? brands[brand] : cart.phoneBrand;
  const phoneModelKnown =
    model ||
    !!(cart.phoneModelKnown && (!brand || phoneBrand === cart.phoneBrand));
  const streamingAppKnown = app || !!cart.streamingAppKnown;
  const prompt = phoneModelKnown
    ? streamingAppKnown
      ? externalQuestion
      : "¿Qué aplicación usas para transmitir desde el celular?"
    : "¿Qué modelo exacto de " +
      (phoneBrand || "celular") +
      " tienes" +
      (streamingAppKnown ? "?" : " y en qué aplicación transmites?");
  return {
    kind: "ask",
    text: prompt,
    cart: {
      asking: true,
      technicalChoice: "headset",
      phoneBrand,
      phoneModelKnown,
      streamingAppKnown,
      headsetPort: cart.headsetPort,
    },
  };
}

export function batteryDetail(texts: string[], cart: Cart): Cart | undefined {
  if (
    !texts.length ||
    texts.length > 3 ||
    texts.some((s) => /[<>@:/%$+-]|\d[.,]\d/.test(s))
  )
    return;
  const q = words(texts.join(" "));
  const opened = cart.technicalChoice === "battery";
  if (!opened && !/\bbaterias? (?:de )?litio\b/.test(q)) return;
  const token =
    /^(?:yo|estoy|buscando|busco|quiero|necesito|es|son|una|la|solo|de|las|seria|para|baterias?|litio|sueltas?|estacion|energia|completa|potencia|salida|capacidad|portatil|recargable|por|favor|[1-9]\d{1,5}(?:mah|ah|watts?|vatios?|wh|w)?|mah|ah|watts?|vatios?|wh|w)$/;
  if (!q.split(" ").every((word) => token.test(word))) return;
  if (/\bsueltas?\b/.test(q) && /\b(?:estacion|completa)\b/.test(q)) return;
  const values = q.match(/\d+/g) ?? [];
  const units = q.match(/(?:^|[ \d])(?:mah|ah|watts?|vatios?|wh|w)\b/g) ?? [];
  if (values.length > 1 || units.length > 1) return;
  const form = /\b(?:suelta|sueltas|solo la bateria)\b/.test(q)
    ? "loose"
    : /\b(?:estacion|completa)\b/.test(q)
      ? "station"
      : undefined;
  const unit = units[0]?.replace(/^[ \d]/, "");
  if ((!opened && !values.length) || (!values.length && !unit && !form)) return;
  const previous = opened ? cart : {};
  return {
    asking: true,
    technicalChoice: "battery",
    batteryForm: form ?? previous.batteryForm,
    batteryValue: values.length ? Number(values[0]) : previous.batteryValue,
    batteryUnit: unit
      ? unit === "mah"
        ? "mAh"
        : unit === "ah"
          ? "Ah"
          : unit === "wh"
            ? "Wh"
            : "W"
      : previous.batteryUnit,
  };
}

export async function technicalReply(
  tx: Prisma.TransactionClient,
  channel: DirectChannel | "WEB",
  number: string,
  previous: string,
  texts: string[],
  cart: Cart,
  policy?: import("./astra-policy").Policy,
): Promise<Answer | undefined> {
  if (
    cart.webOrder ||
    cart.box ||
    !texts.length ||
    texts.some((t) => t.length > 240 || /[@$<>:/]|\d{7}/.test(t))
  )
    return;
  const step = cart.technicalChoice ?? technicalIntent(previous, texts);
  const q = words(texts.join(" "));
  const need = batteryDetail(texts, cart);
  if (step === "battery" && cart.batteryForm === "loose" &&
      /^(?:(?:yo|quiero|para|usa|usar|utilizar|conectar|alimentar|mi|una?|el|la|los|las|y|de|casa|refrigeradoras?|congeladoras?|televisores?|televisor|tv|licuadoras?|focos?|luces) ?)+$/.test(q) &&
      /\b(?:refrigeradoras?|congeladoras?|televisores?|televisor|tv|licuadoras?|focos?|luces)\b/.test(q)) {
    return { kind: "ask", cart: {...cart, asking:true},
      text: "Para esos equipos, ¿ya tienes inversor? Envíame una foto de su etiqueta o dime el voltaje y la capacidad de la batería que necesitas (Ah o Wh)." };
  }
  if (need) {
    const { batteryValue: value, batteryUnit: unit, batteryForm: form } = need;
    if (!unit || !form) {
      const unitQuestion = unit
        ? ""
        : "¿La medida de " + value + " está en mAh, Ah, Wh o W?";
      const formQuestion = form
        ? ""
        : "¿Buscas una batería de litio suelta o una estación completa?";
      return {
        kind: "ask",
        text: [unitQuestion, formQuestion].filter(Boolean).join(" "),
        cart: need,
      };
    }
    if (form === "loose")
      return { kind: "ask", cart: need,
        text: (unit === "W" ? "Buscas una batería suelta y mencionaste " : "Para una batería suelta de ") +
          value +
          " " +
          unit +
          ". ¿Qué equipo y modelo la usa? Si puedes, envía una foto de la etiqueta.",
      };
    if (unit === "W" && value === 3000)
      return technicalReply(tx, channel, number, previous, ["3k3200"], {
        technicalChoice: "power",
      }, policy);
    return ask(
      "No tengo confirmada una estación completa con " +
        value +
        " " +
        unit +
        ". ¿Quieres que una asesora lo verifique?",
    );
  }
  if (
    headsetQuestion(texts) &&
    (step === "connector" ||
      step === "headset" ||
      (cart.choices?.length === 1 && cart.choices[0] === "BT162"))
  ) {
    return ask(
      "En una diadema con micrófono, el micrófono capta tu voz cerca de la boca y los audífonos te permiten escuchar. Para transmitir, la app debe reconocer el micrófono. No tengo confirmada esa función en tu modelo. ¿Qué teléfono y qué app usas?",
      "headset",
    );
  }
  if (!step) return;
  if (step === "headset") {
    const details = headsetDetails(q, cart);
    if (details) return details;
    if (/^(?:usb c|tipo c|lightning)$/.test(q)) {
      const reply = ask(
        "¿También te sirve un micrófono externo para celular en lugar de una diadema?",
        "headset",
      );
      reply.cart.headsetPort = q === "lightning" ? "lightning" : "usb c";
      return reply;
    }
    const offeredExternal = words(previous).endsWith(
      "tambien te sirve un microfono externo para celular en lugar de una diadema",
    );
    if (
      (offeredExternal && q === "no") ||
      /^(?:solo |de |uno de |solo de )?(?:diadema|vincha)$/.test(q)
    )
      return ask(
        "No tengo verificada una diadema compatible con tu teléfono y tu app. ¿Quieres que una asesora lo verifique?",
      );
    if (
      (offeredExternal && affirmative(texts.join(" "))) ||
      /^(?:(?:si|tambien|me sirve|uno|de|un) )*(?:solapa|microfono externo|externo)(?: para celular)?$/.test(
        q,
      )
    ) {
      if (cart.headsetPort)
        return technicalReply(
          tx,
          channel,
          number,
          previous,
          [cart.headsetPort],
          { technicalChoice: "connector" }, policy,
        );
      return ask(
        "¿Qué conexión tiene tu teléfono? 1. USB-C · 2. Lightning · 3. Otra",
        "connector",
      );
    }
    return;
  }
  if (step === "wattage") {
    if (
      affirmative(texts.join(" ")) ||
      /^(?:3200|3200 ?w|3200 vatios)$/.test(q)
    )
      return ask(
        "¿Son 3200 W continuos o de pico? Puedes responder «continuos» o «pico».",
        "wattage",
      );
    if (
      q
        .split(" ")
        .every((t) =>
          /^(?:son|solo|de|es|los|necesito|una|potencia|salida|3200w?|w|vatios|watts|continua|continuos|pico|arranque)$/.test(
            t,
          ),
        ) &&
      /\b(?:continu[oa]s?|pico|arranque)\b/.test(q)
    )
      return ask(
        /\b(?:pico|arranque)\b/.test(q)
          ? "Para revisar el pico de arranque necesito también la potencia continua. ¿Qué equipo y modelo vas a conectar?"
          : "No tengo una estación disponible con salida continua de 3200 W confirmada. ¿Quieres que una asesora revise otras opciones?",
      );
    return;
  }
  const power = step === "power";
  if (power && powerRequirement(texts.join(" ")))
    return ask(
      "La estación 3K3200 figura con 3000 W de salida y 3200 Wh de capacidad. ¿Necesitas 3200 W continuos o solo de pico?",
      "wattage",
    );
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
  if (
    power &&
    /\b(?:salida|potencia|watts?|vatios?|wh|3200)\b/.test(q) &&
    !/\b(?:ya|no|asesora?|pedido|pago|cancelar)\b/.test(q)
  )
    return ask(
      "¿Qué potencia de salida necesitas en W? El número del modelo no indica la potencia.",
      "power",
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
  const offer = await planCart(tx, channel, "precio de " + code, number, {}, [], policy);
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
