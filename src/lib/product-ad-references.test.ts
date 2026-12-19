import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { adReferencesForCodes, rankedAdReferences, readAdReferenceImage } from "./product-ad-references";

test("una referencia revisada puede recuperarse por SKU aunque cambie completamente la escena", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "product-ad-test-"));
  const previous = process.env.PRODUCT_AD_REFERENCES_DIR;
  try {
    process.env.PRODUCT_AD_REFERENCES_DIR = directory;
    const reference = { code: "N2448", file: "eilik.jpg", hash: "ffffffffffffffff", sourceUrl: "https://www.facebook.com/reel/example", reviewedAt: "2026-12-04" };
    await fs.writeFile(path.join(directory, "manifest.json"), JSON.stringify({ version: 1, references: [reference] }));
    assert.equal((await rankedAdReferences("0000000000000000")).length, 0);
    assert.deepEqual(await adReferencesForCodes(["N2448"]), [reference]);
    assert.deepEqual(await adReferencesForCodes(["OTHER"]), []);
    assert.equal(await readAdReferenceImage("../outside.jpg"), null);
    process.env.PRODUCT_AD_REFERENCES_DIR = path.join(directory, "missing");
    assert.deepEqual(await adReferencesForCodes(["N2448"]), []);
  } finally {
    if (previous === undefined) delete process.env.PRODUCT_AD_REFERENCES_DIR;
    else process.env.PRODUCT_AD_REFERENCES_DIR = previous;
    await fs.rm(directory, { recursive: true, force: true });
  }
});
