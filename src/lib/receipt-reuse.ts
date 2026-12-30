import { createHash } from "node:crypto";
import sharp from "sharp";
import type { AstraProof, Prisma } from "@prisma/client";
import { operationKey } from "./astra-settlement";
import type { Read } from "./receipt-vision";
import type { ReceiptWarning } from "./receipt-fields";

const digest = (bytes:Buffer) => createHash("sha256").update(bytes).digest("hex");
export type Inspection = Read & { keys?: {fileKey:string; cropKey:string} };

// Remove uniform margins before computing a second fingerprint. A match here
// is a reason for manual review, never a reason to confirm or cancel a payment.
export async function imageKeys(bytes:Buffer, rendered:Buffer) {
  const cropped = await sharp(rendered,{limitInputPixels:24000000}).rotate()
    .flatten({background:"white"}).greyscale().trim({threshold:22}).png().toBuffer();
  const sample = await sharp(cropped).resize(192,256,{fit:"fill"}).blur(0.6).threshold(165).raw().toBuffer();
  return {fileKey:digest(bytes),cropKey:digest(sample)};
}

type Origin = Pick<AstraProof,"id"|"orderId"|"channel"|"conversationId">;
export async function reuseWarning(tx: Prisma.TransactionClient, f: Origin, scan: Inspection): Promise<ReceiptWarning | undefined> {
  const op = scan.details.operation?.replaceAll("-","").toUpperCase() || null;
  const key = op && operationKey(op);
  const file = scan.keys?.fileKey ?? null, crop = scan.keys?.cropKey ?? null;
  // Serialize concurrent workers on every shared identity, in a stable order.
  for (const value of [...new Set([key,file,crop])].sort()) {
    if (value) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${value}, 1))`;
  }
  if (key && await tx.astraSale.findUnique({where:{settlementKey:key},select:{orderId:true}})) return "reused";
  const [hit] = await tx.$queryRaw<{reason:"copied"|"similar"|"reused"}[]>`
    SELECT CASE WHEN "receiptDetails"->>'fileKey' = ${file} THEN 'copied'
      WHEN replace(upper("receiptDetails"->>'operation'), '-', '') = ${op} THEN 'reused'
      ELSE 'similar' END AS reason
    FROM "AstraProof"
    WHERE id <> ${f.id} AND ("receiptDetails"->>'duplicate') IS DISTINCT FROM 'true' AND (
      "orderId" IS DISTINCT FROM ${f.orderId} OR channel <> ${f.channel} OR "conversationId" <> ${f.conversationId}
    ) AND ("receiptDetails"->>'fileKey' = ${file} OR "receiptDetails"->>'cropKey' = ${crop}
      OR replace(upper("receiptDetails"->>'operation'), '-', '') = ${op})
    LIMIT 1`;
  return hit?.reason;
}
