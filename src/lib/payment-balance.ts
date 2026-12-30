import { fieldsSchema, receiptBankLabel } from "./receipt-fields";

type Proof = { receiptDetails: unknown };
type Entry = { bankLabel: string; operation: string | null; amountCents: number | null; duplicateOf: number | null; needsReview: boolean };
type Balance = null | { review: true; detectedCents?: undefined; differenceCents?: undefined; repeated?: undefined }
  | { review: false; detectedCents: number; differenceCents: number; repeated: boolean };

// Keep one entry per file, even if a different file makes the total uncertain.
// A repeated operation references the first file by its visible, one-based number.
export function receiptBreakdown(totalCents: number, proofs: readonly Proof[]) {
  const operations = new Map<string, number>();
  const entries: Entry[] = [];
  let detectedCents = 0;
  for (const proof of proofs) {
    const details = fieldsSchema.safeParse(proof.receiptDetails).data;
    const operation = details?.operation?.replaceAll("-", "");
    const amountCents = details?.amountCents && Number.isSafeInteger(details.amountCents) ? details.amountCents : null;
    const entry: Entry = { amountCents, duplicateOf: null, needsReview: false,
      bankLabel: details ? receiptBankLabel(details) : "", operation: details?.operation ?? null };
    entries.push(entry);
    if (!amountCents || details?.conflict || details?.duplicate || (proofs.length > 1 && (!operation || operation.length < 6))) {
      entry.needsReview = true;
      continue;
    }
    if (operation) {
      const prior = operations.get(operation);
      if (prior !== undefined) {
        if (entries[prior].amountCents === amountCents) entry.duplicateOf = prior + 1;
        else entries[prior].needsReview = entry.needsReview = true;
        continue;
      }
      operations.set(operation, entries.length - 1);
    }
    detectedCents += amountCents;
  }
  const balance: Balance = !entries.length ? null :
    entries.some(e => e.needsReview) || !Number.isSafeInteger(detectedCents) || !Number.isSafeInteger(totalCents)
      ? { review: true }
      : { review: false, detectedCents, differenceCents: totalCents - detectedCents,
          repeated: entries.some(e => e.duplicateOf !== null) };
  return { entries, balance };
}

// A comparison with attachments, never confirmation of a bank deposit.
export function receiptBalance(totalCents: number, proofs: readonly Proof[]) {
  return receiptBreakdown(totalCents, proofs).balance;
}
