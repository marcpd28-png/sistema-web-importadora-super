import { loadEnvConfig } from "@next/env";
import { readFile, writeFile } from "node:fs/promises";
import { prisma } from "@/lib/prisma";

loadEnvConfig(process.cwd());
async function main() {
  const [input, output] = process.argv.slice(2);
  const catalog: { idERP: string; sku: string }[] = JSON.parse(await readFile(input, "utf8"));
  const skus = new Map(catalog.map(row => [row.idERP, row.sku]));
  const runs = await prisma.productResearchRun.findMany({
    where: {status: "COMPLETED", product: {externalSource: "negocioserp-original"}},
    orderBy: {completedAt: "desc"}, select: {
      product: {select: {externalId: true, code: true}},
      completedAt: true, identifiedBrand: true, identifiedModel: true,
      sources: {select: {url: true, title: true, isOfficial: true, sourceType: true}},
    },
  });
  const evidence = [];
  for (const run of runs) {
    const id = run.product.externalId;
    if (!id || skus.get(id) !== run.product.code) continue;
    const urls = run.sources.filter(source => {
      try {
        const u = new URL(source.url);
        return u.protocol === "https:" && !u.username && !u.password && !u.search &&
          !u.hostname.endsWith("negocioserp.com") && u.hostname.includes(".");
      } catch { return false; }
    });
    if (urls.length) evidence.push({idERP: id, sku: run.product.code, fechaInvestigacion: run.completedAt,
      marcaHistorica: run.identifiedBrand, modeloHistorico: run.identifiedModel, referenciasHistoricas: urls});
  }
  await writeFile(output, JSON.stringify(evidence, null, 2), {flag: "wx", mode: 0o600});
  console.log("Registros con referencias externas:", new Set(evidence.map(x=>x.idERP)).size);
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>prisma.$disconnect());
