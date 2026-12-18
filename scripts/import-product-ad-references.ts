import { promises as fs } from "node:fs";
import path from "node:path";
import { changeReferences, type AdReference } from "../src/lib/product-ad-references";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { prisma } from "../src/lib/prisma";
import { createVisualImageHash } from "../src/lib/product-visual-image-index";

const inputSchema = z.array(z.object({ code: z.string().min(1).max(64), imagePath: z.string().min(1), sourceUrl: z.string().url(), reviewed: z.literal(true), searchTerms: z.array(z.string().trim().min(2).max(80)).max(12).optional() })).min(1).max(100);
async function main() {
  if (!process.argv[2]) throw new Error("Indica un JSON con fotogramas y códigos previamente revisados.");
  const input = inputSchema.parse(JSON.parse(await fs.readFile(process.argv[2], "utf8")));
  const products = await prisma.product.findMany({ where: { code: { in: input.map(item => item.code) } }, select: { code: true, id: true } });
  if (input.some(item => !products.some(product => product.code === item.code))) throw new Error("Un código no existe en el catálogo; no se importó ninguna referencia.");
  const prepared: Array<{ bytes: Buffer; reference: AdReference }> = [];
  for (const item of input) {
    const url = new URL(item.sourceUrl);
    if (url.protocol !== "https:" || !["facebook.com", "www.facebook.com", "web.facebook.com", "www.tiktok.com"].includes(url.hostname)) throw new Error("Usa el enlace original de Facebook o TikTok.");
    const stat = await fs.stat(item.imagePath);
    if (!stat.size || stat.size > 16 * 1024 * 1024) throw new Error("Fotograma fuera del límite de tamaño.");
    const bytes = await sharp(await fs.readFile(item.imagePath), { limitInputPixels: 40_000_000 }).rotate().resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    const file = createHash("sha256").update(item.code).update(bytes).digest("hex") + ".jpg";
    prepared.push({ bytes, reference: { code: item.code, productId: products.find(p => p.code === item.code)!.id, file, hash: await createVisualImageHash(bytes), sourceUrl: item.sourceUrl, reviewedAt: new Date().toISOString(), searchTerms: item.searchTerms } });
  }
  let total = 0;
  await changeReferences(async (existing, root) => {
    for (const item of prepared) await fs.writeFile(path.join(root, item.reference.file), item.bytes, { mode: 0o600 });
    const references = [...new Map([...existing, ...prepared.map(item => item.reference)].map(item => [item.file, item])).values()];
    total = references.length;
    return references;
  });
  console.log(JSON.stringify({ imported: prepared.length, references: total, codes: [...new Set(input.map(item => item.code))] }));
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Import failed"); process.exitCode = 1; }).finally(() => prisma.$disconnect());
