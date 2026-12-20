import type { Prisma } from "@prisma/client";
import { buildSellableProductWhere } from "./store-shared";
import { normalizeRequest } from "./astra-sales-context";
import { getPublicProductName } from "./product-name";
import { webDeliveryCents, webMoney, orderUnitPrice, storedWebOrder, type WebOrder } from "./web-order";
import { matchesProductQuery, productQueryTerms } from "./catalog-query";
import { identities } from "./astra-catalog-retrieval";
import { verifyOrder, WebOrderConflict } from "./web-order-service";

export type DirectChannel = "WHATSAPP" | "MESSENGER";
export type Cart = {
  asking?: boolean;
  choices?: string[];
  quantity?: number;
  box?: boolean;
  webOrder?: WebOrder;
  deliverySet?: boolean;
  delivery?: "delivery" | "pickup";
};
export type Answer = { kind: "select" | "summary" | "pay" | "ask" | "notice" | "stop"; text: string; cart: Cart };
const money = (n: number) => webMoney(n, "S/");
const filter = buildSellableProductWhere;
const words = (s: string) =>
  normalizeRequest(s)
    .replace(/[^a-z0-9 ]/g, " ")
    .trim()
    .split(/\s+/);
const unit = (s: string) => (s.length > 4 ? s.replace(/(or|on|al|il|ar|ol|an|el)es$/, "$1").replace(/s$/, "") : s);
const safeName = (s: string) =>
  getPublicProductName(s)
    .replace(/[\r\n]/g, " ")
    .slice(0, 70);
const result = (kind: Answer["kind"], text: string, cart: Cart = {}): Answer => ({
  kind,
  text,
  cart: kind === "ask" ? { ...cart, asking: true } : cart,
});

export function orderConfirmation(raw: string) {
  return /^(?:s[ií][, ]+)?confirmo(?: (?:mi |el )?(?:pedido|compra))?(?: (P-[\dA-F]{10}))?[.!]?$/i.exec(
    raw.trim(),
  );
}

export function cartSummary(order: WebOrder, deliverySet: boolean) {
  return [
    "Pedido " + order.number,
    ...order.items.map(
      (i) =>
        i.quantity +
        (i.mode === "box" ? " caja(s) de " + i.unitsPerBox : " unid.") +
        " · " +
        safeName(i.name) +
        " (" +
        i.code +
        ") · " +
        money(i.lineCents),
    ),
    !deliverySet
      ? "Subtotal " + money(order.subtotalCents) + ". ¿Recojo en tienda o envío?"
      : (order.delivery === "pickup"
          ? "Recojo gratis · Total "
          : "Envío estimado " + money(order.shippingCents) + " · Total estimado ") +
        money(order.totalCents) +
        ".\n¿Está bien? Escribe «Confirmo mi pedido» para recibir el QR y las cuentas.",
  ].join("\n");
}

// Ignore numbers in model names and power ratings when extracting quantities.
export async function planCart(
  tx: Prisma.TransactionClient,
  channel: DirectChannel,
  raw: string,
  number: string,
  last: Cart = {},
  offerCodes: string[] = [],
): Promise<Answer | undefined> {
  if (raw.length > 240 || /[@$<>:/]|www\.|[0-9][.,][0-9]/.test(raw)) return;
  const prev = storedWebOrder(last);
  const q = normalizeRequest(raw)
    .replace(/^(?:hola |buenos dias |buenas tardes )/, "")
    .replace(/ por favor$/, "");
  if (prev && /^(?:cancelar|cancela|olvida|anula)(?: (?:el |mi )?pedido)?$/.test(q))
    return result("stop", "Dejé sin efecto el resumen. No se generó el pedido.");
  const confirm = orderConfirmation(raw);
  if (confirm) {
    if (!prev || !last.deliverySet || (confirm[1] && confirm[1].toUpperCase() !== prev.number))
      return result(
        "ask",
        prev && !last.deliverySet
          ? "¿Prefieres recojo en tienda o envío?"
          : "Primero revisemos tu pedido. ¿Qué producto y cuántas unidades quieres?",
        last,
      );
    const checked = await verifyOrder(tx, prev, prev.number);
    return result("pay", "", { webOrder: checked, deliverySet: true });
  }
  if (
    !q ||
    /\d{8}|\b(?:no|nunca|devolucion|reembolso|reclamo|asesor|asesora|pague|abono|pago|comprobante|cancele|cancelar|transferi|ya compre|garantia|falla|boleta|factura)\b/.test(
      q,
    )
  )
    return;
  const wantsDelivery = /\b(?:envio|delivery|a domicilio)\b/.test(q);
  const pickup = /\b(?:recojo|recoger|recogerlo|retiro)\b/.test(q);
  if (wantsDelivery && pickup) return;
  const delivery = wantsDelivery ? "delivery" : pickup ? "pickup" : (last.delivery ?? prev?.delivery ?? "pickup");
  const deliverySet = Boolean(wantsDelivery || pickup || last.deliverySet);
  const newItem = /^(?:agrega|agregar|anade|tambien quiero|suma)\b/.test(q);
  const sales =
    /^(?:quiero|me llevo|me interesa|quisiera|deseo|mandame|dame|necesito|comprar|pedido|voy a llevar|me lo llevo|lo quiero|hacer un pedido|realizar un pedido|quiero comprar|precio|cuanto cuesta|tienen)\b/.test(
      q,
    );
  const picking =
    /^(?:quiero (?:el |la ))?(?:el |la |opcion )*([123]|primer[oa]?|segund[oa]|tercer[oa]?)(?: por favor)?$/.exec(
      q,
    );
  const choices = last.choices?.length ? last.choices : offerCodes;
  const selected =
    picking && choices.length > 1
      ? choices[
          Number(
            picking[1]
              .replace(/^primer.*$/, "1")
              .replace(/^segund.*$/, "2")
              .replace(/^tercer.*$/, "3"),
          ) - 1
        ]
      : "";
  const clean = q
    .replace(
      /^(?:agrega|agregar|anade|tambien quiero|suma|quiero|me llevo|me interesa|quisiera|deseo|mandame|dame|necesito|pedido|voy a llevar|me lo llevo|lo quiero|hacer un pedido|precio|cuanto cuesta|tienen) ?/,
      "",
    )
    .replace(/^(?:comprar|pedir|llevar|(?:hacer|realizar) (?:un|mi) pedido|un pedido|mi pedido) ?/, "")
    .replace(
      /\b(?:para |con |en |por )?(?:recojo(?: en tienda)?|recoger(?:lo)?(?: en tienda)?|retiro|delivery|envio|a domicilio)\b/g,
      " ",
    )
    .trim();
  const amount =
    /^(\d{1,5}|uno?|una|dos|tres|cuatro|cinco|seis|diez)(?:\s+(?:unidad(?:es)?|unds?|cajas?|piezas?|unid))?(?:\s+|$)/.exec(
      clean,
    );
  const written: Record<string, number> = {
    un: 1,
    una: 1,
    uno: 1,
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
    seis: 6,
    diez: 10,
  };
  const qty = amount && !selected ? Number(amount[1]) || written[amount[1]] : undefined;
  const box = /\bcajas?\b/.test(q) || !!(selected && last.box);
  const intent = sales || !!last.asking || newItem || !!selected || !!qty || !!(prev && (wantsDelivery || pickup));
  if (!intent && channel === "MESSENGER" && !last.choices?.length) return;
  if (!intent && !last.choices?.length && q.split(" ").length > 10) return;
  if (!intent && /^(?:hola|ok|ya|si|gracias|listo|buenas|todo bien)$/.test(q)) return;
  if (amount && !qty && !selected) return;
  const query = (selected ? "" : clean.slice(amount?.[0].length || 0))
    .replace(/^(?:de |el |la |del |las |los )+/, "")
    .trim();
  const terms = words(query).filter(
    (w) =>
      w && !["de", "del", "en", "el", "la", "los", "las", "con", "para", "color", "codigo", "modelo"].includes(w),
  );
  let code = selected || (!terms.length && choices.length === 1 ? choices[0] : undefined);
  const lineChange = prev && !terms.length && !newItem && !selected;
  if (!code && terms.length && productQueryTerms(query).length && !/\b(?:y|mas|o)\b/.test(query)) {
    const candidates = await identities();
    const key = query.replace(/[^a-z0-9]/g, "");
    const exact = candidates.filter((p) => p.code.toLowerCase().replace(/[^a-z0-9]/g, "") === key);
    const matching = exact.length
      ? exact
      : candidates.filter((p) => {
          const name = words(safeName(p.name)).map(unit);
          return terms.every((t) => name.includes(unit(t))) || matchesProductQuery(p, query);
        });
    const matches = !matching.length
      ? []
      : await tx.product.findMany({
          where: {
            AND: [
              filter(),
              { stockUnits: { gt: 0 }, unitPrice: { gt: 0 }, id: { in: matching.map((p) => p.id) } },
            ],
          },
          select: { name: true, code: true, unitPrice: true, stockUnits: true },
        });
    if (matches.length === 1) code = matches[0].code;
    else if (matches.length > 1) {
      const options = matches
        .sort((a, b) => b.stockUnits - a.stockUnits || a.code.localeCompare(b.code))
        .slice(0, 3);
      return result(
        "select",
        "¿Cuál prefieres?\n" +
          options
            .map(
              (p, i) =>
                i +
                1 +
                ". " +
                safeName(p.name) +
                " (" +
                p.code +
                ") · " +
                money(Math.round(Number(p.unitPrice) * 100)) +
                " c/u",
            )
            .join("\n") +
          "\nResponde con el número de opción.",
        {
          choices: options.map((o) => o.code),
          quantity: qty ?? 1,
          box,
          delivery,
          deliverySet,
          ...(prev && newItem ? { webOrder: prev } : {}),
        },
      );
    }
  }
  if (lineChange && (pickup || wantsDelivery || qty)) {
    if (qty && prev.items.length !== 1)
      return result("ask", "¿De qué producto quieres cambiar la cantidad? Indícame el código.", last);
    if (qty) code = prev.items[0].code;
  } else if (!code) {
    if (!intent || (!sales && !newItem && !choices.length && !prev)) return;
    if (terms.length && channel === "MESSENGER" && !prev && !newItem && !last.asking) return;
    return result(
      "ask",
      choices.length > 1
        ? "¿Qué modelo prefieres? Indica el número de opción o el código."
        : "¿Qué producto quieres pedir? Dime el modelo o descríbelo e indica la cantidad.",
      last,
    );
  }
  if (!intent && !code) return;
  const inputs = (prev && (newItem || lineChange || selected) ? prev.items : []).map((i) => ({
    code: i.code,
    quantity: i.quantity,
    mode: i.mode,
  }));
  if (code) {
    const mode = box || (lineChange && prev.items[0].mode === "box") ? ("box" as const) : ("unit" as const);
    const quantity = qty ?? (last.choices?.includes(code) ? last.quantity : undefined) ?? 1;
    const same = inputs.find((i) => i.code === code && i.mode === mode);
    if (same) same.quantity = newItem || selected ? same.quantity + quantity : quantity;
    else inputs.push({ code, quantity, mode });
  }
  if (!inputs.length || inputs.length > 5)
    return result("ask", "Puedo preparar hasta cinco productos distintos por pedido.", last);
  const rows = await tx.product.findMany({
    where: { AND: [filter(), { code: { in: inputs.map((i) => i.code) } }] },
  });
  const items = inputs.map((i) => {
    const p = rows.find((r) => r.code === i.code);
    if (!p) throw new WebOrderConflict("Producto no disponible.");
    const priceCents = Math.round(
      100 *
        orderUnitPrice({
          ...i,
          unitPrice: Number(p.unitPrice),
          boxPrice: Number(p.boxPrice),
          wholesaleMinQty: p.wholesaleMinQty,
          wholesalePrice: p.wholesalePrice === null ? null : Number(p.wholesalePrice),
        }),
    );
    return { ...i, priceCents, unitsPerBox: i.mode === "box" ? p.unitsPerBox : null };
  });
  const totalCents = items.reduce(
    (sum, i) => sum + i.priceCents * i.quantity,
    delivery === "delivery" ? webDeliveryCents : 0,
  );
  const order = await verifyOrder(tx, { items, delivery, note: "", totalCents }, number);
  return result("summary", cartSummary(order, deliverySet), { webOrder: order, deliverySet });
}
