import { operationKey } from "./astra-settlement";
import { fieldsSchema } from "./receipt-fields";
import { proofLink } from "./astra-sales-links";
import { quoteDocumentPath, quoteFilename } from "./quote-document";
import { methodKey, methodLabels } from "./payment-evidence";
import type { AstraProof } from "@prisma/client";

const plain = (s: string) => s.replace(/[\p{Cc}\p{Cf}*_~]/gu, " ").replace(/\s+/g, " ").trim();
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
  const text = [
    "🟢 *Venta confirmada · " + number + "*",
    date + " · " + input.channel,
    quote ? "Cotización " + plain(quote.quoteNumber) : "",
    "Cliente · " + plain(input.name),
    input.phone ? "Celular · " + plain(input.phone) : "",
    "Entrega · " + plain(input.delivery),
    "Pago · S/ " + input.total + " · " + plain(input.method),
    input.operation ? "Operación · " + input.operation : "",
  ].filter(Boolean).join("\n");
  const method = methodKey(input.method);
  const summary = {
    name: plain(input.name), delivery: plain(input.delivery), total: input.total,
    method: method === "unknown" ? plain(input.method) : methodLabels[method],
    operationSuffix: input.operation?.slice(-4) ?? null,
    quoteNumber: quote ? plain(quote.quoteNumber) : null,
  };
  return { id: input.id, number, text, files, missing, summary };
}
