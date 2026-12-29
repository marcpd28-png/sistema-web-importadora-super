// Probe the deployed PostgreSQL trigger without committing a product or touching real SKUs.
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const db = new PrismaClient({ log: [] });
const code = "check-" + randomUUID();
const rollback = new Error("rollback");
try {
  try {
    await db.$transaction(async tx => {
      const { id } = await tx.product.create({
        data: { code, slug: code, name: code, unitPrice: 10, stockUnits: 2, syncEnabled: true },
      });
      await tx.product.update({ where: { id }, data: { isVisible: false, catalogHiddenBy: code } });
      const restocked = await tx.product.update({
        where: { id }, data: { stockUnits: 5, unitPrice: 11, isVisible: true },
      });
      assert.equal(restocked.isVisible, false);
      assert.equal(restocked.stockUnits, 5);
      assert.equal(Number(restocked.unitPrice), 11);
      assert.equal(restocked.syncEnabled, true);
      const restored = await tx.product.update({
        where: { id }, data: { isVisible: true, catalogHiddenBy: null },
      });
      assert.equal(restored.isVisible, true);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
  assert.equal(await db.product.count({ where: { code } }), 0);
  console.log("Catalog hide, stock update, republication and rollback verified.");
} catch {
  console.error("Catalog visibility check failed.");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
