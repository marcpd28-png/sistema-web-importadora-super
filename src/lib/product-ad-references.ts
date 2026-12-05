import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { visualImageHashDistance } from "./product-visual-image-index";

const referenceSchema = z.object({ code: z.string().min(1).max(64), file: z.string().regex(/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/), hash: z.string().regex(/^[a-f0-9]{16}$/), sourceUrl: z.string().url(), reviewedAt: z.string(), searchTerms: z.array(z.string().trim().min(2).max(80)).max(12).optional() });
const manifestSchema = z.object({ version: z.literal(1), references: z.array(referenceSchema).max(10000) });
export type AdReference = z.infer<typeof referenceSchema>;
const directory = () => process.env.PRODUCT_AD_REFERENCES_DIR || "/home/IMPORTADORA-media/product-ad-references";
let cached: { directory: string; expires: number; references: AdReference[] } | null = null;

async function approvedReferences() {
  const root = directory();
  if (!cached || cached.directory !== root || cached.expires < Date.now()) {
    const manifest = manifestSchema.parse(JSON.parse(await fs.readFile(path.join(root, "manifest.json"), "utf8")));
    cached = { directory: root, expires: Date.now() + 30_000, references: manifest.references };
  }
  return cached.references;
}

/** Scene changes can invalidate a frame hash while its SKU is found by OCR. */
export async function adReferencesForCodes(codes: string[]) {
  try { return (await approvedReferences()).filter(reference => codes.includes(reference.code)); }
  catch { return []; }
}

/** Only explicitly reviewed frame-to-SKU associations enter identification. */
export async function rankedAdReferences(hash: string, limit = 12) {
  try {
    return (await approvedReferences()).map(reference => ({ ...reference, distance: visualImageHashDistance(hash, reference.hash) }))
      .filter(reference => reference.distance <= 22).sort((a, b) => a.distance - b.distance).slice(0, limit);
  } catch { return []; }
}

export async function readAdReferenceImage(file: string) {
  if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(file)) return null;
  try {
    const target = path.join(directory(), file);
    if ((await fs.stat(target)).size > 8 * 1024 * 1024) return null;
    const data = await sharp(await fs.readFile(target), { limitInputPixels: 40_000_000 }).rotate()
      .resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    return data.length <= 900_000 ? `data:image/jpeg;base64,${data.toString("base64")}` : null;
  } catch { return null; }
}
