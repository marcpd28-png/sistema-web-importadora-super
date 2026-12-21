import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, symlink, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prisma } from "../prisma";
import { FacturadorClient } from "./client";
import { processSheet } from "./editorial-inbound";
import { ErpSyncAlreadyRunningError, ErpSyncCancelledError, reserveErpSync } from "./sync";
import { enqueueSyncEvent, processSyncQueue } from "./sync-processor";

test("ERP completes a queued sync before changing releases", {
  skip: process.env.ERP_WORKER_TEST !== "1",
  timeout: 45000,
}, async t => {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.pathname, "/erp_worker_test");
  t.after(() => prisma.$disconnect());
  assert.equal(await prisma.erpSyncLog.count(), 0, "Use a fresh test database");
  assert.equal(await prisma.product.count(), 0);

  const home = await mkdtemp(join(tmpdir(), "erp-worker-"));
  const current = join(home, "current");
  t.after(() => rm(home, { recursive: true, force: true }));
  await symlink(process.cwd(), current, "junction");
  let pageCount = 0;
  const api = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (!req.url?.includes("/items/records")) return res.end('{"data":[]}');
    // The next release becomes current in the middle of the download.
    if (++pageCount === 1) {
      await unlink(current);
      await symlink(tmpdir(), current, "junction");
    }
    const data = pageCount === 1
      ? [{ id: 88, internal_id: "CURRENT", description: "Actual", stock: 55, sale_unit_price: 17 }]
      : [{ id: 89, internal_id: "NEW", description: "Nuevo", stock: 3, sale_unit_price: 25,
          name_long: "<p>Color: Azul</p>", factory_code: "Peso: 50 g" }];
    res.end(JSON.stringify({ meta: { last_page: 2 }, data }));
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => { api.close(); });
  const addr = api.address();
  assert.ok(addr && typeof addr !== "string");
  process.env.FACTURADOR_API_URL = "http://127.0.0.1:" + addr.port;
  process.env.FACTURADOR_API_TOKEN = "local-test";
  process.env.FACTURADOR_SYNC_SOURCE = "local-test";
  const client = new FacturadorClient();
  const request = { trigger: "MANUAL", syncMode: "FULL", worker: {} } as const;
  const old = await prisma.erpSyncLog.create({
    data: { source: client.source, updatedAt: new Date(0) },
  });
  const jobs = await Promise.allSettled([reserveErpSync(client, request), reserveErpSync(client, request)]);
  const started = jobs.find(result => result.status === "fulfilled");
  assert.ok(started);
  assert.ok(jobs.some(result => result.status === "rejected" && result.reason instanceof ErpSyncAlreadyRunningError));
  const where = { id: started.value.id };
  assert.equal((await prisma.erpSyncLog.findUniqueOrThrow({ where: { id: old.id } })).status, "ERROR");
  await prisma.erpSyncLog.update({ where, data: { updatedAt: new Date(0) } });
  await assert.rejects(reserveErpSync(client, request), ErpSyncAlreadyRunningError);

  for (const code of ["CURRENT", "HISTORICAL"]) {
    await prisma.product.create({
      data: {
        code, slug: code, name: code, externalSource: client.source, externalId: "88",
        stockUnits: 1, unitPrice: 12, syncEnabled: true,
        lastSyncedAt: code === "CURRENT" ? new Date(0) : new Date(),
      },
    });
  }
  const child = spawn(process.execPath, ["--import", "tsx", "prisma/erp-sync-scheduler.ts"], {
    env: { ...process.env, ERP_WORKER_HOME: home, ERP_SYNC_SCHEDULER_ENABLED: "0" },
    stdio: "inherit",
    timeout: 30000,
    killSignal: "SIGKILL",
  });
  const [exitCode] = await once(child, "exit");
  assert.equal(exitCode, 0);
  assert.equal(pageCount, 2);
  const log = await prisma.erpSyncLog.findUniqueOrThrow({ where });
  assert.equal(log.status, "SUCCESS");
  assert.equal(log.errorCount, 0);
  assert.equal(log.fetchedCount, 2);
  assert.equal(log.createdCount, 1);
  assert.equal(log.updatedCount, 1);
  const fresh = await prisma.product.findUniqueOrThrow({
    where:{code:"NEW"}, include:{specifications:true,digitalProfile:true},
  });
  assert.equal(fresh.technicalSpecs,"- **Color:** Azul\n- **Peso:** 50 g");
  assert.equal(fresh.specifications.length,2);
  assert.equal(fresh.digitalProfile?.status,"PUBLICADA");
  const editor = {internal_id:"NEW",name_long:"Color: Azul\nFuncionamiento silencioso.",factory_code:"Peso: 50 g"};
  const preview = await processSheet(client.source,editor,{stamp:""});
  assert.ok(typeof preview!=="string" && preview.status==="VISTA_PREVIA");
  assert.equal(preview.additions.length,1);
  assert.equal(await processSheet(client.source,{...editor,name_long:"Sonido estéreo."},{stamp:preview.stamp}),"CAMBIO");
  assert.equal(await prisma.productSpecification.count({where:{productId:fresh.id}}),2);
  const saved = await processSheet(client.source,editor,{stamp:preview.stamp});
  assert.ok(typeof saved!=="string" && saved.status==="IMPORTADA");
  await processSheet(client.source,editor,{stamp:preview.stamp});
  const after = await prisma.product.findUniqueOrThrow({where:{id:fresh.id},include:{specifications:true}});
  assert.equal(after.specifications.length,3);
  assert.ok(after.technicalSpecs?.startsWith(fresh.technicalSpecs));
  assert.equal(after.stockUnits,fresh.stockUnits);
  assert.equal(String(after.unitPrice),String(fresh.unitPrice));
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { code: "CURRENT" } })).stockUnits, 55);
  assert.equal((await prisma.product.findUniqueOrThrow({ where: { code: "HISTORICAL" } })).stockUnits, 1);
  await t.test("late ERP events leave the archived SKU intact and current stock still updates", async () => {
    const whereOld = { code: "HISTORICAL" };
    const archived = await prisma.product.update({
      where: whereOld, data: { isVisible: false, syncEnabled: false },
    });
    const updated_at = new Date().toISOString();
    await enqueueSyncEvent("HISTORICAL", "PRODUCT_STOCK_UPDATED", { updated_at, stock: 999 });
    await enqueueSyncEvent("HISTORICAL", "PRODUCT_UPDATED", {
      updated_at, product: { id: 88, internal_id: "HISTORICAL", description: "Anterior", stock: 8, sale_unit_price: 12 },
    });
    await enqueueSyncEvent("CURRENT", "PRODUCT_STOCK_UPDATED", { updated_at, stock: 42 });
    assert.deepEqual(await processSyncQueue(), { processed: 3, completed: 3, failed: 0 });
    assert.deepEqual(await prisma.product.findUniqueOrThrow({ where: whereOld }), archived);
    assert.equal((await prisma.product.findUniqueOrThrow({ where: { code: "CURRENT" } })).stockUnits, 42);
    assert.equal(await prisma.syncEventQueue.count({
      where: { sku: "HISTORICAL", status: "COMPLETED", errorMessage: { contains: "histórico" } },
    }), 2);
  });
  const pending = await reserveErpSync(client, request);
  await prisma.erpSyncLog.update({ where: pending, data: { status: "CANCELED", cancelRequestedAt: new Date() } });
  await assert.rejects(reserveErpSync(client, { ...request, worker: { resumeId: pending.id } }), ErpSyncCancelledError);
});
