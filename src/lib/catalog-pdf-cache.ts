import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "./prisma";

const cacheDirectory = path.join(process.cwd(), ".cache", "catalog-pdf");
const imageDirectory = path.join(cacheDirectory, "photos-v1");
const selectionDirectory = path.join(cacheDirectory, "selection");
const encoding = new Map<string, Promise<Buffer>>();
let buildScope: Promise<string> | undefined;

async function publish(file: string, data: Buffer | string) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(temp, data, { flag: "wx" });
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => undefined);
  }
}

export async function cachedCatalogPhoto(source: Buffer, prepare: (source: Buffer) => Promise<Buffer>) {
  // Prices, stock and channel file limits can change without changing a photo.
  const key = createHash("sha256").update(source).digest("hex");
  const pending = encoding.get(key);
  if (pending) return pending;
  const file = path.join(imageDirectory, key + ".jpg");
  const job = (async () => {
    const cached = await readFile(file).catch(() => undefined);
    if (cached && cached.length > 4 && cached.readUInt16BE(0) === 0xffd8 && cached.readUInt16BE(cached.length - 2) === 0xffd9) return cached;
    const jpeg = await prepare(source);
    await publish(file, jpeg).catch(() => undefined);
    return jpeg;
  })().finally(() => encoding.delete(key));
  encoding.set(key, job);
  return job;
}

export async function currentCatalogSelection(query: string, resolveIds: (value: string) => Promise<string[]>) {
  // A new build can change the meaning of a category even when stock is unchanged.
  buildScope ??= readFile(path.join(process.cwd(), ".next", "BUILD_ID"), "utf8").catch(() => randomUUID());
  const key = createHash("sha256").update(await buildScope).update("\0").update(query).digest("hex");
  const file = path.join(selectionDirectory, key + ".json");
  // The PostgreSQL row version changes on every product write. Pair it with the
  // primary key so inserts, replacements and deletions also invalidate membership.
  // The caller still reads the selected rows, their prices and their media afresh.
  const [versions, saved] = await Promise.all([
    prisma.$queryRaw<Array<{ revision: string }>>`SELECT md5(COALESCE(string_agg(md5(id) || xmin::text, ',' ORDER BY id), '')) AS revision FROM "Product"`.catch(() => null),
    readFile(file, "utf8").then(value => JSON.parse(value)).catch(() => null),
  ]);
  if (!versions?.[0]) return resolveIds(query);
  const revision = versions[0].revision;
  if (saved?.revision === revision && Array.isArray(saved.ids) && saved.ids.every((id: unknown) => typeof id === "string")) {
    return saved.ids as string[];
  }
  const ids = await resolveIds(query);
  if (ids.length) await publish(file, JSON.stringify({ revision, ids })).catch(() => undefined);
  return ids;
}
