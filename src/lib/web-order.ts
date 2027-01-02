import { z } from "zod";
import { chatOrderCode } from "./chat-order-code";
import { isMetroDistrict, shalomOffices } from "./shalom-directory";
import { districts, shalomFee, shalomFreeFromCents, shalomTransferCents, storePickup } from "./delivery-quote";

// Amounts crossing the chat boundary use integer minor units.
// A district without a rate requires a quote. Shalom collects its own freight.
export const webDeliveryCents = 0;
export const courierPickupLabel = "Recojo por motorizado del cliente";
const cents = z.number().int().nonnegative().safe();
const quantity = z.number().int().positive().max(2147483647);
const orderItem = z.object({
  code: z.string().min(1).max(64),
  mode: z.enum(["unit", "box"]),
  quantity, priceCents: cents, unitsPerBox: quantity.nullable(),
}).strict();

const field = (max: number) => z.string().trim().min(2).max(max).regex(/^[^\p{Cc}\p{Cf}]+$/u);
const contact = {
  recipient: field(180).regex(/\p{L}/u), phone: z.string().regex(/^9\d{8}$/),
};
export const limaDelivery = z.object({
  ...contact,
  district: field(100).refine(name => districts.some(row => row.name === name)),
  address: field(220).refine(text => text.length >= 5 && /\p{L}/u.test(text)),
  reference: z.string().trim().max(140).regex(/^[^\p{Cc}\p{Cf}]*$/u).default(""),
}).strict();
export type LimaDelivery = z.infer<typeof limaDelivery>;

export function limaAddress(place: LimaDelivery) {
  return [place.address, place.district, place.reference && "Ref. " + place.reference].filter(Boolean).join(" · ");
}

// Historical receipts have neither a street address nor a document.
const shalomReceipt = z.object({
  district: field(100), area: field(160), agency: field(250),
  ...contact,
  address: field(500).optional(),
  dniLast4: z.string().regex(/^\d{4}$/).optional(),
}).strict();
export type ShalomDelivery = z.infer<typeof shalomReceipt>;

export const provinceError = "Completa nombres, apellidos, DNI de 8 dígitos, celular de 9 dígitos y agencia de Shalom.";
const personName = field(90).regex(/^[\p{L}\p{M}]+(?:[ '’.-]+[\p{L}\p{M}]+)*$/u)
  .refine(value => (value.match(/\p{L}/gu) ?? []).length >= 2);

// New provincial requests must include both parts of the recipient's name.
export const shalomDelivery = shalomReceipt.omit({address:true, dniLast4:true}).extend({
  surnames: personName.optional(),
  dni: z.string().regex(/^\d{8}$/).optional(),
}).refine(place => isMetroDistrict(place.district, place.area)
  ? !place.surnames && !place.dni
  : !!place.surnames && !!place.dni && personName.safeParse(place.recipient).success &&
    place.recipient.length + place.surnames.length < 180, provinceError);

export function shalomSnapshot(input: z.infer<typeof shalomDelivery>): ShalomDelivery | undefined {
  const parsed = shalomDelivery.safeParse(input);
  if (!parsed.success) return;
  const {district, area, agency, phone, recipient, surnames, dni} = parsed.data;
  const office = shalomOffices(district, area).find(row => row.name === agency);
  if (!office?.address.trim()) return;
  // Full DNI belongs only to the private order, never to the chat payload.
  return {district, area, agency, phone, recipient: surnames ? recipient + " " + surnames : recipient,
    address:office.address, ...(dni && {dniLast4:dni.slice(-4)})};
}

export function provinceCustomer(value: unknown) {
  const place = shalomDelivery.safeParse(value).data;
  if (!place?.dni) return;
  const receipt = shalomSnapshot(place);
  if (!receipt) return;
  return {name:receipt.recipient, phone:receipt.phone, documentType:"DNI", documentNumber:place.dni,
    address:shalomAddress(receipt)};
}

export function shalomAddress(place: ShalomDelivery) {
  return "Shalom · " + [place.agency, place.address, place.district, place.area !== place.district ? place.area : ""].filter(Boolean).join(" · ");
}

export const webOrderInput = z.object({
  confirmOrder: z.literal(true).optional(),
  summaryId: z.string().regex(/^astra-web-[a-f0-9]{64}$/).optional(),
  referral: z.string().regex(/^[a-f0-9]{48}$/).optional(),
  sessionId: z.string().uuid(), requestId: z.string().uuid(),
  items: z.array(orderItem).min(1).max(500),
  delivery: z.enum(["pickup", "delivery"]),
  pickupByCourier: z.literal(true).optional(),
  shalom: shalomDelivery.optional(),
  lima: limaDelivery.optional(),
  note: z.string().trim().max(300).default(""),
  totalCents: cents,
}).strict().refine(({ items }) =>
  new Set(items.map(item => item.code + ":" + item.mode)).size === items.length,
  "El carrito contiene líneas repetidas.").refine(o => {
    if (o.pickupByCourier && o.delivery !== "pickup") return false;
    if (!o.shalom && !o.lima && !o.summaryId) return true;
    if (!o.confirmOrder || o.items.some(i => i.mode === "box") || (o.shalom && o.lima)) return false;
    return o.shalom || o.lima ? o.delivery === "delivery" : o.delivery === "pickup";
  });

export type WebOrderInput = z.infer<typeof webOrderInput>;

const receipt = z.object({
  number: z.string().regex(chatOrderCode), currency: z.string().min(1).max(16),
  delivery: z.enum(["pickup", "delivery"]), note: z.string().max(300),
  pickupByCourier: z.literal(true).optional(),
  shalom: shalomReceipt.optional(),
  lima: limaDelivery.optional(),
  // Absent on receipts issued before the warehouse transfer was introduced.
  shalomTransfer: z.literal(true).optional(),
  dispatchDay: z.string().max(80).optional(),
  items: z.array(orderItem.extend({
    unitCents: cents.optional(), wholesaleCents: cents.optional(), wholesaleMin: quantity.optional(),
    name: z.string().max(500), wholesale: z.boolean(), lineCents: cents,
  })).min(1).max(500),
  shippingPending: z.boolean().optional(), subtotalCents: cents, shippingCents: cents, totalCents: cents,
}).refine(o => {
  if (o.pickupByCourier && (o.delivery !== "pickup" || o.shippingCents || o.shippingPending)) return false;
  if (o.shalomTransfer && !o.shalom) return false;
  if (!o.shalom && !o.lima) return true;
  if (o.delivery !== "delivery" || o.items.some(i => i.mode !== "unit") ||
    o.totalCents !== o.subtotalCents + o.shippingCents) return false;
  if (o.shalom) return !o.lima && o.shippingPending === false &&
    o.shippingCents === (o.shalomTransfer ? shalomFee(o.subtotalCents) : 0);
  return o.shippingPending === true ? !o.shippingCents : o.shippingPending === false;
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

export function shalomTransferMessage(order: WebOrder) {
  if (!order.shalomTransfer) return "";
  return order.shippingCents
    ? `📦 Incluimos S/ ${order.shippingCents / 100} por llevar tu pedido del almacén a Shalom.`
    : `🎁 ¡Traslado del almacén a Shalom gratis desde S/ ${shalomFreeFromCents / 100}! Ahorras S/ ${shalomTransferCents / 100}.`;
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
    ...(order.lima ? [limaAddress(order.lima), order.lima.recipient + " · " + order.lima.phone,
      ...(order.dispatchDay ? ["Salida prevista · " + order.dispatchDay] : [])] : []),
    ...(order.shalom ? [shalomAddress(order.shalom), order.shalom.recipient + " · " + order.shalom.phone,
      ...(order.shalomTransfer ? [shalomTransferMessage(order)] : []),
      "Pago a Super " + money(order.totalCents) + ". El flete se paga a Shalom al recoger."] :
      order.shippingPending ? ["Envío por cotizar con una asesora. Espera el total antes de pagar."] : [
      order.delivery === "delivery" ? "Envío " + money(order.shippingCents) : (order.pickupByCourier ? courierPickupLabel : "Recojo en tienda") + " · Gratis · " + storePickup.address,
      "Total " + money(order.totalCents),
    ]),
    ...(order.note ? ["Nota del cliente · " + order.note] : []),
  ].join("\n");
}
