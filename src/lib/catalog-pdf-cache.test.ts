import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { cachedCatalogPhoto } from "./catalog-pdf-cache";

test("dos catálogos comparten la foto preparada y un fallo de conversión se puede reintentar", async t => {
  const source = Buffer.from(randomUUID());
  const checksum = createHash("sha256").update(source).digest("hex");
  t.after(() => unlink(path.join(process.cwd(), ".cache", "catalog-pdf", "photos-v1", checksum + ".jpg")).catch(() => undefined));
  await assert.rejects(cachedCatalogPhoto(source, async () => { throw new Error("Falló la conversión"); }));
  let calls = 0;
  const prepare = async () => {
    calls++;
    return sharp({ create: { width: 3, height: 5, channels: 3, background: "#112233" } }).jpeg().toBuffer();
  };
  const [first, simultaneous] = await Promise.all([cachedCatalogPhoto(source, prepare), cachedCatalogPhoto(source, prepare)]);
  assert.deepEqual(first, simultaneous);
  assert.deepEqual(await cachedCatalogPhoto(source, prepare), first);
  assert.equal(calls, 1);
});
