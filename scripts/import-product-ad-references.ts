import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { prisma } from "../src/lib/prisma";
import { createVisualImageHash } from "../src/lib/product-visual-image-index";

const inputSchema = z.array(z.object({ code: z.string().min(1).max(64), imagePath: z.string().min(1), sourceUrl: z.string().url(), reviewed: z.literal(true), searchTerms: z.array(z.string().trim().min(2).max(80)).max(12).optional() })).min(1).max(100);
async function main() {
  if (!process.argv[2]) throw new Error("Indica un JSON con fotogramas y códigos previamente revisados.");
  const input = inputSchema.parse(JSON.parse(await fs.readFile(process.argv[2], "utf8")));
  const root = process.env.PRODUCT_AD_REFERENCES_DIR || "/home/IMPORTADORA-media/product-ad-references";
  const products = await prisma.product.findMany({ where: { code: { in: input.map(item => item.code) } }, select: { code: true } });
  if (input.some(item => !products.some(product => product.code === item.code))) throw new Error("Un código no existe en el catálogo; no se importó ninguna referencia.");
  const prepared = [];
  for (const item of input) {
    const url = new URL(item.sourceUrl);
    if (url.protocol !== "https:" || !["facebook.com", "www.facebook.com", "web.facebook.com", "www.tiktok.com"].includes(url.hostname)) throw new Error("Usa el enlace original de Facebook o TikTok.");
    const stat = await fs.stat(item.imagePath);
    if (!stat.size || stat.size > 16 * 1024 * 1024) throw new Error("Fotograma fuera del límite de tamaño.");
    const bytes = await sharp(await fs.readFile(item.imagePath), { limitInputPixels: 40_000_000 }).rotate().resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    const file = createHash("sha256").update(item.code).update(bytes).digest("hex") + ".jpg";
    prepared.push({ bytes, reference: { code: item.code, file, hash: await createVisualImageHash(bytes), sourceUrl: item.sourceUrl, reviewedAt: new Date().toISOString(), searchTerms: item.searchTerms } });
  }
  await fs.mkdir(root, { recursive: true });
  let existing: Array<{ file: string }> = [];
  try { existing = JSON.parse(await fs.readFile(path.join(root, "manifest.json"), "utf8")).references ?? []; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  for (const item of prepared) await fs.writeFile(path.join(root, item.reference.file), item.bytes);
  const references = [...new Map([...existing, ...prepared.map(item => item.reference)].map(item => [item.file, item])).values()];
  const temporary = path.join(root, `manifest-${randomUUID()}.json`);
  await fs.writeFile(temporary, JSON.stringify({ version: 1, references }, null, 2));
  await fs.rename(temporary, path.join(root, "manifest.json"));
  console.log(JSON.stringify({ imported: prepared.length, references: references.length, codes: [...new Set(input.map(item => item.code))] }));
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Import failed"); process.exitCode = 1; }).finally(() => prisma.$disconnect());
