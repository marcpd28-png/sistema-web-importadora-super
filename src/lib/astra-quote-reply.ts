import type { Prisma } from "@prisma/client";
import {
  planCart,
  type Answer,
  type Cart,
  type DirectChannel,
} from "./astra-chat-cart";
import { words } from "./astra-policy";
import { photoIntent } from "./astra-photo-request";
import { salesGuard } from "./astra-eligibility";
import { buildSellableProductWhere } from "./store-shared";
import { isAdultAssistantProduct } from "./shop-assistant";
import {
  preference,
  guideSelection,
  sellingPoint,
} from "./astra-selling-points";

type Receipt = Cart & {
  followup?: boolean;
  sourceQuote?: string;
  quoted?: boolean;
  replyToFollowup?: string;
};

// A follow-up belongs to a single outgoing message, never to the cart.
export function cartFromReceipt(value: Receipt): Cart {
  const cart = { ...value };
  delete cart.followup;
  delete cart.quoted;
  delete cart.sourceQuote;
  delete cart.replyToFollowup;
  return cart;
}

export function replyTopic(raw: string, previous: string) {
  if (raw.length > 100 || /[<>@/$]/.test(raw)) return;
  const q = words(raw).replace(/ (?:por favor|porfa)$/, "");
  const before = words(previous);
  if (preference(raw)) return "comparison";
  if (
    /^(?:(?:buscaba|busco|lo quiero|la quiero|es|seria|quiero|necesito) )?para (?:(?:mi|un|una) )?(?:nina|nino|hija|hijo|ninas|ninos)$/.test(
      q,
    )
  )
    return "child";
  if (
    /^(?:(?:en|color|la quiero en|tienes en|tiene en) )?(?:rosa|rosado|rosada|pink)$/.test(
      q,
    )
  )
    return "pink";
  if (
    /^(?:(?:en|color|la quiero en|tienes en|tiene en) )?(?:azul|blue)$/.test(q)
  )
    return "blue";
  if (
    photoIntent(raw) === "request" &&
    /^(?:(?:me )?(?:puedes? )?(?:envia|enviar|manda|mandar|muestra|mostrar|pasa)(?:me)? )?(?:las? |una )?(?:fotos?|imagenes?|imagen) (?:de )?(?:lo que (?:tienes?|hay|tienen)|los que (?:hay|tienes?|tienen)|los disponibles|los modelos disponibles)$/.test(
      q,
    )
  )
    return "photos";
  if (
    /\b(?:ambiente|habitacion|cuarto|sala)\b/.test(before) &&
    /\b(?:compacto|enfriador|ventilador|ab 12)\b/.test(before) &&
    /^(?:(?:es )?para )?(?:la |el |mi )?(?:sala|cuarto|habitacion|dormitorio)(?: (?:y|o) (?:la |el |mi )?(?:sala|cuarto|habitacion|dormitorio))?$/.test(
      q,
    )
  )
    return "room";
}

export async function quoteReply(
  tx: Prisma.TransactionClient,
  chat: { channel: DirectChannel | "WEB"; conversationId: string },
  raw: string,
  previous: string,
  number: string,
  receipt: Receipt,
  policy?: import("./astra-policy").Policy,
): Promise<Answer | undefined> {
  const topic = replyTopic(raw, previous);
  if (!topic || receipt.webOrder || receipt.box || receipt.detailChoice) return;
  const cart = cartFromReceipt(receipt);
  const active = cart.choices ?? [];
  if (topic === "comparison") {
    if (!active.length || active.length > 3 || cart.compare) return;
    const products = await tx.product.findMany({
      where: {
        AND: [buildSellableProductWhere(), salesGuard],
        code: { in: active },
        unitPrice: { gt: 1 },
        stockUnits: { gt: 0 },
      },
      select: {
        name: true,
        code: true,
        unitPrice: true,
        stockUnits: true,
        technicalSpecs: true,
        category: true,
        brand: true,
      },
    });
    if (
      products.length !== active.length ||
      products.some((p) => isAdultAssistantProduct(p))
    )
      return;
    return guideSelection(
      active.map((code) => products.find((p) => p.code === code)!),
      raw,
      cart,
    );
  }
  let codes = active;
  if (!codes.length && receipt.followup && receipt.sourceQuote) {
    const source = await tx.astraCheckout.findFirst({
      where: {
        id: receipt.sourceQuote,
        channel: chat.channel,
        conversationId: chat.conversationId,
        status: "accepted",
        kind: { in: ["ask", "select"] },
      },
      select: { payload: true },
    });
    codes = (source?.payload as Cart | null)?.choices ?? [];
  }
  if (!codes.length || codes.length > 5) return;
  const select = {
    code: true,
    name: true,
    technicalSpecs: true,
    brand: true,
    category: true,
  };
  const items = await tx.product.findMany({
    where: { code: { in: codes } },
    select,
  });
  const query = (code: string) =>
    planCart(
      tx,
      chat.channel,
      "precio de " + code.replaceAll("-", " "),
      number,
      {}, [], policy,
    );
  const offer = async (code: string, lead: string) => {
    if (!/^[A-Z0-9-]{2,36}$/.test(code)) return;
    const answer = await query(code);
    if (
      answer?.kind !== "ask" ||
      answer.cart.webOrder ||
      answer.cart.choices?.length !== 1 ||
      answer.cart.choices[0] !== code ||
      !answer.text.includes("(" + code + ")") ||
      !answer.text.includes("S/")
    )
      return;
    return { ...answer, text: lead ? lead + "\n" + answer.text : answer.text };
  };
  const eligible = {
    AND: [buildSellableProductWhere(), salesGuard],
    stockUnits: { gt: 0 },
    unitPrice: { gt: 1 },
  };
  const mentioned = (p: (typeof items)[number]) => {
    const before = " " + words(previous) + " ";
    const model = words(
      p.technicalSpecs?.match(/(?:^|\n)[-* ]*modelo[:* ]+([^\n]+)/i)?.[1] ?? "",
    );
    if (
      model.length >= 4 &&
      /[a-z]/.test(model) &&
      /\d/.test(model) &&
      before.includes(" " + model + " ")
    )
      return true;
    // Some sheets give only a product family. Require a shared phrase with
    // a model number in the title rather than matching generic category words.
    const tokens = words(p.name).split(" ");
    return tokens.some(
      (word, i) =>
        i >= 2 &&
        /\d{3,}/.test(word) &&
        before.includes(" " + tokens.slice(i - 2, i + 1).join(" ") + " "),
    );
  };
  if (topic === "photos") {
    if (active.length > 1 && active.length <= 3)
      return planCart(
        tx,
        chat.channel,
        "envíame fotos de cada uno",
        number,
        cart,
        [], policy,
      );
    if (active.length === 1) return offer(active[0], "");
    // An earlier list may contain unrelated accessories. Match the actual model
    // in the clarification before using any of those candidates.
    const matches = items.filter(mentioned);
    if (matches.length === 1)
      return offer(
        matches[0].code,
        "Te envío el modelo disponible para que lo compares con tu foto.",
      );
    return;
  }
  if (topic === "room") {
    if (
      !items.some(
        (p) =>
          /\b(?:ventilador|enfriador)\b/.test(words(p.name)) &&
          (active.includes(p.code) || mentioned(p)),
      )
    )
      return;
    const fans = await tx.product.findMany({
      where: {
        ...eligible,
        name: { contains: "ventilador", mode: "insensitive" },
        technicalSpecs: { contains: "pedestal", mode: "insensitive" },
      },
      select,
      orderBy: [{ stockUnits: "desc" }, { code: "asc" }],
      take: 60,
    });
    for (const p of fans) {
      if (
        isAdultAssistantProduct(p) ||
        !/\b(?:16|18|20) pulgadas\b/.test(words(p.technicalSpecs ?? "")) ||
        /\b(?:celular|laptop|mini|repuesto|soporte)\b/.test(words(p.name))
      )
        continue;
      const result = await offer(
        p.code,
        "Para sala y cuarto, otra opción es este ventilador de pedestal de " +
          words(p.technicalSpecs ?? "").match(/\b(?:16|18|20) pulgadas\b/)![0] +
          ". A diferencia del enfriador, solo mueve aire. La ficha no indica la cobertura en m².",
      );
      if (result) return result;
    }
    return;
  }
  if (
    active.length !== 1 ||
    items.length !== 1 ||
    isAdultAssistantProduct(items[0])
  )
    return;
  const name = words(items[0].name);
  const kids = (s: string) =>
    /\b(?:tablet|blackview link)\b/.test(s) &&
    /\b(?:kids|infantil|ninos)\b/.test(s) &&
    !/\b(?:soporte|protector|funda|estuche|cable)\b/.test(s);
  if (!kids(name)) return;
  if (topic === "child") {
    const original = await offer(active[0], "");
    if (!original) return;
    const point = policy?.training?.behavior?.detail!==false && sellingPoint(items[0]);
    return {
      kind: "ask",
      text:
        "La " +
        (name.includes("tab 20 kids") ? "Tab 20 Kids" : "tablet " + active[0]) +
        " es un modelo infantil. " +
        (point ? point + ". " : "") +
        "¿Qué color prefieres? Puedo revisar azul o rosado.",
      cart: { ...cart, asking: true },
    };
  }
  if (
    topic === "blue" &&
    /\b(?:azul|blue)\b/.test(words(items[0].name + " " + active[0]))
  )
    return offer(active[0], "");
  const color = topic === "blue" ? "blue" : "pink";
  const options = await tx.product.findMany({
    where: {
      ...eligible,
      OR: [
        { name: { contains: color, mode: "insensitive" } },
        {
          name: {
            contains: topic === "blue" ? "azul" : "rosada",
            mode: "insensitive",
          },
        },
      ],
    },
    select,
    orderBy: { unitPrice: "asc" },
    take: 150,
  });
  for (const item of options) {
    if (!kids(words(item.name)) || isAdultAssistantProduct(item)) continue;
    const result = await offer(
      item.code,
      "Esta es una opción infantil en " +
        (topic === "blue" ? "azul" : "rosado") +
        ". Revisa el modelo y la capacidad.",
    );
    if (result) return result;
  }
}
