import { fieldsSchema } from "./receipt-fields";

// This is a comparison with the attachments, never confirmation of a deposit.
export function receiptBalance(totalCents: number, proofs: readonly { receiptDetails: unknown }[]) {
  if (!proofs.length) return null;
  const operations = new Map<string, number>();
  let detectedCents = 0;
  let repeated = false;
  for (const proof of proofs) {
    const details = fieldsSchema.safeParse(proof.receiptDetails).data;
    if (!details?.amountCents || details.duplicate || !Number.isSafeInteger(details.amountCents))
      return { review: true } as const;
    const operation = details.operation?.replaceAll("-", "");
    if (proofs.length > 1 && (!operation || operation.length < 6)) return { review: true } as const;
    if (operation) {
      const prior = operations.get(operation);
      if (prior !== undefined) {
        if (prior !== details.amountCents) return { review: true } as const;
        repeated = true;
        continue;
      }
      operations.set(operation, details.amountCents);
    }
    detectedCents += details.amountCents;
  }
  if (!Number.isSafeInteger(detectedCents)) return { review: true } as const;
  return { review: false, detectedCents, differenceCents: totalCents - detectedCents, repeated } as const;
}
