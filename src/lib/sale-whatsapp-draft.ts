import { operationKey } from "./astra-settlement";
import { fieldsSchema } from "./receipt-fields";
import { proofLink } from "./astra-sales-links";
import { quoteDocumentPath, quoteFilename } from "./quote-document";
import { methodKey, methodLabels } from "./payment-evidence";
import type { AstraProof, OrderItem } from "@prisma/client";
import { saleCaptionLimit } from "./sale-share";

const plain = (s: string) => s.replace(/[\p{Cc}\p{Cf}*_~]/gu, " ").replace(/\s+/g, " ").trim();
// Underscores and punctuation can be part of a SKU, address or email.
const field = (s?: string | null) => (s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();
const phoneKey = (s: string) => s.replace(/\D/g, "").replace(/^51(?=9\d{8}$)/, "");
type DispatchItem = Pick<OrderItem, "code" | "quantity" | "name" | "tierLabel">;

function products(items: DispatchItem[], available: number, hasQuote: boolean) {
  if (!items.length) return "";
  const lines = items.map(item => {
    const pack = item.tierLabel?.startsWith("CAJA") ? " " + field(item.tierLabel) : "";
    return item.quantity + pack + " × " + field(item.code);
  });
  const full = "Productos\n" + lines.map((line, i) => line + " · " + plain(items[i].name)).join("\n");
  if (full.length <= available || !hasQuote) return full;
  const compact = "Productos · " + lines.join(" / ");
  return compact.length <= available ? compact : "Productos · Ver códigos y cantidades en la cotización PDF";
}
export function verifiedReference(key: string, note: string, proofs: Pick<AstraProof,"receiptDetails">[]) {
  // Staff confirmation writes the verified value at the end of the review.
  // A bank settlement may only have a digest. Never trust OCR on its own.
  const manual = note.match(/· Operación ([A-Z0-9-]{6,64})$/)?.[1];
  const candidates = [manual, ...proofs.map(p => fieldsSchema.safeParse(p.receiptDetails).data?.operation)];
  return candidates.find(v => v && operationKey(v) === key) || null;
}

export function matchingProof(proofs: AstraProof[], key: string, cents: number) {
  const matches = proofs.filter(p => {
    const details = fieldsSchema.safeParse(p.receiptDetails).data;
    return details?.operation && operationKey(details.operation) === key &&
      !details.warning && !details.conflict && !details.duplicate && (details.amountCents == null || details.amountCents === cents);
  });
  return matches.length === 1 ? matches[0] : null;
}

export function draftPacket(input: {
  id: string; number: string; name: string; phone: string; delivery: string; total: string;
  method: string; operation: string | null; channel: string; confirmedAt: Date;
  email?: string | null; documentType?: string | null; documentNumber?: string | null;
  recipient?: boolean; webContact?: { name: string; phone: string };
  addressPending?: boolean; freight?: string; dispatchDay?: string; note?: string; items?: DispatchItem[];
  quote: { id: string; quoteNumber: string } | null; proof: AstraProof | null;
}) {
  const { number, quote, proof } = input;
  const missing = [];
  const files = [];
  if (quote) files.push({ path: quoteDocumentPath(quote.id), name: quoteFilename(quote.quoteNumber), kind: "PDF" });
  else missing.push("cotización vigente");
  if (proof) files.push({ path: proofLink(proof), name: "Comprobante-" + number, kind: proof.kind });
  else missing.push("comprobante inequívoco");
  if (!input.operation) missing.push("operación verificable");
  if (!plain(input.phone)) missing.push("teléfono");
  const date = input.confirmedAt.toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" });
  const method = methodKey(input.method);
  const summary = {
    name: plain(input.name), phone: field(input.phone), delivery: field(input.delivery), total: input.total,
    method: method === "unknown" ? plain(input.method) : methodLabels[method],
    operation: input.operation,
    quoteNumber: quote ? field(quote.quoteNumber) : null,
  };
  const contact = input.webContact;
  const distinctContact = contact && (phoneKey(contact.phone) !== phoneKey(summary.phone) ||
    plain(contact.name).toLowerCase() !== summary.name.toLowerCase());
  const note = plain(input.note || "");
  const addressWarning = input.addressPending ? "Confirmar dirección o agencia antes de despachar" : "";
  const header = [
    "🟢 *Pedido " + number + " · Pago confirmado*",
    date + " · " + input.channel,
    quote ? "Cotización · " + summary.quoteNumber : "",
    (input.recipient ? "Destinatario" : "Cliente") + " · " + (summary.name || "Por confirmar"),
    summary.phone ? "Celular · " + summary.phone : "",
    field(input.documentNumber) ? (field(input.documentType) || "Documento") + " · " + field(input.documentNumber) : "",
    field(input.email) ? "Correo · " + field(input.email) : "",
    distinctContact ? "Contacto del chat · " + plain(contact.name) + " · " + field(contact.phone) : "",
    "Entrega · " + summary.delivery,
    addressWarning,
    input.freight,
    input.dispatchDay ? "Salida prevista · " + plain(input.dispatchDay) : "",
    note && !summary.delivery.includes(note) ? "Nota del pedido · " + note : "",
    "Pago · S/ " + summary.total + " · " + summary.method,
    summary.operation ? "Operación · " + summary.operation : "",
  ].filter(Boolean).join("\n");
  const detail = products(input.items || [], saleCaptionLimit - header.length - 1, !!quote);
  const text = [header, detail].filter(Boolean).join("\n");
  return { id: input.id, number, text, files, missing, summary, addressWarning };
}
