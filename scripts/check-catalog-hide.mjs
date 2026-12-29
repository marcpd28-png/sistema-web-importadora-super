// Probe the deployed PostgreSQL trigger without committing a product or touching real SKUs.
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { hideFromCatalog, publishInCatalog } = createRequire(import.meta.url)("../src/lib/catalog-visibility.ts");

const db = new PrismaClient({ log: [] });
const code = "check-" + randomUUID();
const rollback = new Error("rollback");
try {
  try {
    await db.$transaction(async tx => {
      const { id } = await tx.product.create({
        data: { code, slug: code, name: code, unitPrice: 10, stockUnits: 2, syncEnabled: true },
      });
      const hide = hideFromCatalog({ userId: code, name: "Test operator" });
      await tx.product.update({ where: { id }, data: hide });
      const restocked = await tx.product.update({
        where: { id }, data: { stockUnits: 5, unitPrice: 11, isVisible: true },
      });
      assert.equal(restocked.isVisible, false);
      assert.equal(restocked.catalogHiddenByName, "Test operator");
      assert.equal(restocked.catalogHiddenAt.getTime(), hide.catalogHiddenAt.getTime());
      assert.equal(restocked.stockUnits, 5);
      assert.equal(Number(restocked.unitPrice), 11);
      assert.equal(restocked.syncEnabled, true);
      const restored = await tx.product.update({
        where: { id }, data: publishInCatalog,
      });
      assert.equal(restored.isVisible, true);
      assert.equal(restored.catalogHiddenBy, null);
      assert.equal(restored.catalogHiddenByName, null);
      assert.equal(restored.catalogHiddenAt, null);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
  assert.equal(await db.product.count({ where: { code } }), 0);
  console.log("Catalog hide operator and time, stock update, republication and rollback verified.");
} catch {
  console.error("Catalog visibility check failed.");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
