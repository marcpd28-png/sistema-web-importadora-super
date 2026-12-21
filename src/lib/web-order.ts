import { z } from "zod";

// Amounts crossing the chat boundary use integer minor units.
// A delivery has no payable total until the assigned advisor quotes it.
export const webDeliveryCents = 0;
const cents = z.number().int().nonnegative().safe();
const quantity = z.number().int().positive().max(2147483647);
const orderItem = z.object({
  code: z.string().min(1).max(64),
  mode: z.enum(["unit", "box"]),
  quantity, priceCents: cents, unitsPerBox: quantity.nullable(),
}).strict();

export const webOrderInput = z.object({
  confirmOrder: z.literal(true).optional(),
  referral: z.string().regex(/^[a-f0-9]{48}$/).optional(),
  sessionId: z.string().uuid(), requestId: z.string().uuid(),
  items: z.array(orderItem).min(1).max(500),
  delivery: z.enum(["pickup", "delivery"]),
  note: z.string().trim().max(300).default(""),
  totalCents: cents,
}).strict().refine(({ items }) =>
  new Set(items.map(item => item.code + ":" + item.mode)).size === items.length,
  "El carrito contiene líneas repetidas.");

export type WebOrderInput = z.infer<typeof webOrderInput>;

const receipt = z.object({
  number: z.string().regex(/^P-[A-F0-9]{10}$/), currency: z.string().min(1).max(16),
  delivery: z.enum(["pickup", "delivery"]), note: z.string().max(300),
  items: z.array(orderItem.extend({
    unitCents: cents.optional(), wholesaleCents: cents.optional(), wholesaleMin: quantity.optional(),
    name: z.string().max(500), wholesale: z.boolean(), lineCents: cents,
  })).min(1).max(500),
  shippingPending: z.boolean().optional(), subtotalCents: cents, shippingCents: cents, totalCents: cents,
});

export type WebOrder = z.infer<typeof receipt>;

export function storedWebOrder(value: unknown) {
  const parsed = z.object({ webOrder: receipt }).safeParse(value);
  return parsed.success ? parsed.data.webOrder : undefined;
}

export function webMoney(amount: number, symbol: string) {
  return symbol + " " + (amount / 100).toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function orderUnitPrice(item: {
  mode: "unit" | "box"; quantity: number; boxPrice: number | null; unitPrice: number;
  wholesalePrice: number | null; wholesaleMinQty: number;
}) {
  if (item.mode === "box") return item.boxPrice ?? 0;
  return item.wholesalePrice !== null && item.wholesalePrice > 0 && item.quantity >= item.wholesaleMinQty
    ? item.wholesalePrice : item.unitPrice;
}

export function quotedOrder(order: WebOrder | undefined, quote?: {shippingCents: number|null; closedAt: Date|null} | null) {
  if (!order?.shippingPending || !quote?.closedAt || quote.shippingCents === null) return order;
  return {...order, shippingPending: false, shippingCents:quote.shippingCents, totalCents:order.subtotalCents + quote.shippingCents};
}

export function webOrderText(order: WebOrder) {
  const money = (n: number) => webMoney(n, order.currency);
  return [
    "Pedido " + order.number + (order.shippingPending ? "" : " · " + money(order.totalCents)),
    ...order.items.map(line => {
      const label = line.mode === "box" ? " caja(s) de " + line.unitsPerBox : " unid.";
      return line.code + " · " + line.name + "\n" + line.quantity + label + " × " + money(line.priceCents) +
        (line.wholesale ? " (mayorista)" : "") + " = " + money(line.lineCents);
    }),
    "Subtotal " + money(order.subtotalCents),
    ...(order.shippingPending ? ["Envío por cotizar con una asesora. Espera el total antes de pagar."] : [
      order.delivery === "delivery" ? "Envío " + money(order.shippingCents) : "Recojo en tienda · Gratis",
      "Total " + money(order.totalCents),
    ]),
    ...(order.note ? ["Nota del cliente · " + order.note] : []),
  ].join("\n");
}
