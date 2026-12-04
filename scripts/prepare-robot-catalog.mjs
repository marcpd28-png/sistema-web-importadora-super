import { createRequire } from "node:module";

// Run with node --env-file=.env --import tsx from the active store release.
const require = createRequire(import.meta.url);
const pdf = require("../src/lib/catalog-pdf.ts");
const { prisma } = require("../src/lib/prisma.ts");
const request = pdf.parseCatalogRequest("Catálogo de robots");
try {
  const started = performance.now();
  const bundle = pdf.generateCatalogPdfBundle
    ? await pdf.generateCatalogPdfBundle(request, { maxBytes: 5 * 1024 * 1024 })
    : { documents: [await pdf.generateCatalogPdf(request)] };
  const count = bundle.documents.reduce((sum, part) => sum + part.productCount, 0);
  if (!count) throw new Error("El catálogo preparado no contiene productos.");
  console.log(JSON.stringify({ products: count, files: bundle.documents.length,
    generated: bundle.documents.some(part => part.generated), ms: Math.round(performance.now() - started) }));
} finally {
  await prisma.$disconnect();
}
