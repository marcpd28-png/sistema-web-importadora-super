import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { offerSchema } from "./astra-publication";
import { visualSources } from "./astra-video-sources";
import { createVisualImageHash, visualImageHashDistance } from "./product-visual-image-index";

const referenceSchema = z.object({ code: z.string().min(1).max(64), file: z.string().regex(/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/), hash: z.string().regex(/^[a-f0-9]{16}$/), productId: z.string().optional(), origin: z.enum(visualSources).optional(), sourceUrl: z.string().url().optional(), offer: offerSchema.optional(), reviewedAt: z.string(), searchTerms: z.array(z.string().trim().min(2).max(80)).max(12).optional() });
const manifestSchema = z.object({ version: z.literal(1), references: z.array(referenceSchema).max(10000) });
export type AdReference = z.infer<typeof referenceSchema>;
const directory = () => process.env.PRODUCT_AD_REFERENCES_DIR || "/home/IMPORTADORA-media/product-ad-references";
let cached: { directory: string; expires: number; references: AdReference[] } | null = null;

async function approvedReferences(fresh=false) {
  const root = directory();
  if (fresh || !cached || cached.directory !== root || cached.expires < Date.now()) {
    const manifest = manifestSchema.parse(JSON.parse(await fs.readFile(path.join(root, "manifest.json"), "utf8")));
    cached = { directory: root, expires: Date.now() + 5_000, references: manifest.references };
  }
  return cached.references;
}

async function eligibleReferences(includeVideo: boolean) {
  const refs = await approvedReferences();
  return includeVideo ? refs : refs.filter(ref => visualOrigin(ref) === "Foto propia");
}

/** Scene changes can invalidate a frame hash while its SKU is found by OCR. */
export async function adReferencesForCodes(codes: string[], includeVideo = true) {
  try { const keys = new Set(codes); return (await eligibleReferences(includeVideo)).filter(reference => keys.has(reference.code)); }
  catch { return []; }
}

/** Only explicitly reviewed frame-to-SKU associations enter identification. */
export async function rankedAdReferences(hash: string, limit = 12, includeVideo = true) {
  try {
    return (await eligibleReferences(includeVideo)).map(reference => ({ ...reference, distance: visualImageHashDistance(hash, reference.hash) }))
      .filter(reference => reference.distance <= 22).sort((a, b) => a.distance - b.distance).slice(0, limit);
  } catch { return []; }
}

export async function readAdReferenceImage(file: string, edge = 1024) {
  if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(file)) return null;
  try {
    const target = path.join(directory(), file);
    if ((await fs.stat(target)).size > 8 * 1024 * 1024) return null;
    const data = await sharp(await fs.readFile(target), { limitInputPixels: 40_000_000 }).rotate()
      .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    return data.length <= 900_000 ? `data:image/jpeg;base64,${data.toString("base64")}` : null;
  } catch { return null; }
}

export type VisualSource = typeof visualSources[number];

export function visualOrigin(ref: AdReference): VisualSource {
  return ref.origin ?? (ref.sourceUrl?.includes("tiktok.com/") ? "TikTok" : "Facebook");
}

export async function listVisualReferences(fresh=false) {
  try { return await approvedReferences(fresh); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

// Order only references approved for the actual catalogue identity. Two
// near-identical exports of the same photo don't count as two useful views.
export function ownViews(refs:AdReference[], item:{id:string;code:string}, hashes:string[] = []) {
  const distance=(ref:AdReference)=>Math.min(...hashes.map(h=>visualImageHashDistance(h,ref.hash)),65);
  const eligible=refs.filter(r=>r.productId===item.id && r.code===item.code && visualOrigin(r)==="Foto propia")
    .map(r=>({r,d:distance(r)})).sort((a,b)=>a.d-b.d || b.r.reviewedAt.localeCompare(a.r.reviewedAt));
  const first=eligible[0]?.r;
  if(!first)return [];
  const second=eligible.find(({r})=>r.file!==first.file && visualImageHashDistance(first.hash,r.hash)>=6)?.r;
  return second ? [first,second] : [first];
}

export async function hasOwnViews(){
  const groups=new Map<string,AdReference[]>();
  for (const r of await listVisualReferences().catch(()=>[])) {
    if(!r.productId || visualOrigin(r)!=="Foto propia")continue;
    const key=JSON.stringify([r.productId,r.code]);
    const group=groups.get(key)??[];
    group.push(r);
    groups.set(key,group);
  }
  return [...groups.values()].some(group=>group.length>=2 &&
    ownViews(group,{id:group[0].productId!,code:group[0].code}).length===2);
}

export class ReferenceError extends Error {}

// All operators share a private, persistent directory. Re-read under the lock
// and swap the manifest atomically so a worker cannot see half an update.
export async function changeReferences(change: (current: AdReference[], root: string) => Promise<AdReference[]>) {
  const root = directory();
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const lock = path.join(root, ".owner-write");
  const handle = await fs.open(lock, "wx", 0o600);
  const tmp = path.join(root, randomUUID() + ".tmp");
  try {
    cached = null;
    const existing = await listVisualReferences();
    const next = await change(existing, root);
    const manifest = manifestSchema.parse({ version: 1, references: next });
    await fs.writeFile(tmp, JSON.stringify(manifest), { mode: 0o600 });
    await fs.rename(tmp, path.join(root, "manifest.json"));
    cached = null;
  } finally {
    await handle.close();
    await fs.unlink(lock);
    await fs.unlink(tmp).catch(() => {});
  }
}

export async function addVisualReference(bytes: Buffer, product: { code: string; id: string }, origin: VisualSource, terms: string[], publication: Pick<AdReference,"sourceUrl"|"offer"> = {}) {
  const image = sharp(bytes, { failOn: "error", limitInputPixels: 16_000_000 });
  const info = await image.metadata();
  if (!["png", "jpeg", "webp"].includes(info.format ?? "") || (info.pages ?? 1) > 1 ||
      Math.min(info.width || 0, info.height || 0) < 100) throw new ReferenceError("Usa una foto o un fotograma nítido de al menos 100 píxeles por lado.");
  const jpg = await image.rotate().resize({ width: 1024, height: 1024, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
  const file = "owner-" + createHash("sha256").update(jpg).digest("hex") + ".jpg";
  const reference = referenceSchema.parse({ code: product.code, productId: product.id, file, origin,
    hash: await createVisualImageHash(jpg), reviewedAt: new Date().toISOString(), searchTerms: terms, sourceUrl: publication.sourceUrl, offer: publication.offer });
  await changeReferences(async (refs, root) => {
    const previous = refs.find(r => r.file === file);
    if (previous && (previous.code !== product.code || previous.productId !== product.id)) {
      throw new ReferenceError("Esa imagen ya está vinculada a otro producto. Revisa la referencia anterior.");
    }
    if (!previous && refs.length >= 10000) throw new ReferenceError("La biblioteca está llena.");
    await fs.writeFile(path.join(root, file), jpg, { mode: 0o600 });
    return [...refs.filter(r => r.file !== file), reference];
  });
}

export async function detachVisualReference(file: string, reviewedAt: string) {
  await changeReferences(async refs => {
    const next = refs.filter(r => r.file !== file || r.reviewedAt !== reviewedAt);
    if (next.length === refs.length) throw new ReferenceError("La referencia cambió. Actualiza la lista.");
    return next;
  });
}
