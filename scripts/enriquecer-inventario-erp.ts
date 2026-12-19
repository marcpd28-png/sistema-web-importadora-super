import { loadEnvConfig } from "@next/env";
import { createHash } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { extractCatalogTechnicalAttributes } from "@/lib/catalog-technical-attributes";
import { STOREFRONT_CATEGORIES, STOREFRONT_FAMILIES } from "@/lib/storefront-taxonomy";
import { prisma } from "@/lib/prisma";
import { FacturadorClient } from "@/lib/facturador/client";
import sharp from "sharp";

loadEnvConfig(process.cwd());
type Row = {
  idERP: string; sku: string; titulo: string; descripcionERP: string;
  imagenERP: string | null; categoriaPropuesta: string | null; categoriaIdERP: string | null; marcasMencionadas: string[];
};
type Ocr = { ruta: string; lineas?: string[]; error?: string };
const cache = resolve("tmp/lecturas-empaques");

async function main() {
  const [input, output, reader] = process.argv.slice(2);
  const soloCache = process.argv.includes("--solo-cache");
  if (!input || !output || !reader) throw new Error("Indique inventario JSON, salida nueva y lector OCR compilado.");
  const rows: Row[] = JSON.parse(await readFile(input, "utf8"));
  const client = new FacturadorClient();
  const [categories, brands] = await Promise.all([client.getCategories(), client.getBrands()]);
  const categoryNames = new Map(categories.map(c => [String(c.id), String(c.name).trim()]));
  const brandNames = new Set(brands.map(b => String(b.name).trim().toUpperCase()));
  const products = await prisma.product.findMany({ where: { externalSource: "negocioserp-original" }, select: {
    externalId: true, code: true, brand: true, sourceImageUrl: true, localImageUrl: true,
    specifications: { select: { name: true, value: true } }, technicalSpecs: true,
  } });
  const byId = new Map(products.map(p => [p.externalId, p]));
  const paths = new Map<string, string>();
  const cachedByUrl = new Map(products.filter(p => p.sourceImageUrl && p.localImageUrl?.startsWith("/uploads/products/"))
    .map(p => [p.sourceImageUrl!, resolve("public" + p.localImageUrl)]));
  await mkdir(cache, {recursive: true});
  const errors = new Map<string, string>();
  const images = [...new Set(rows.map(r => r.imagenERP).filter((v): v is string => !!v))];
  async function prepareImages() {
    let url: string | undefined;
    while ((url = images.pop()) !== undefined) {
    try {
      const local = cachedByUrl.get(url);
      if (local && local.startsWith(resolve("public/uploads/products") + "/") && await access(local).then(() => true, () => false)) {
        paths.set(url, local);
        continue;
      }
      const parsed = new URL(url);
      if (parsed.origin !== "https://original.negocioserp.com" || !parsed.pathname.startsWith("/storage/uploads/items/")) throw new Error("URL fuera del directorio de imágenes");
      const dest = resolve(cache, createHash("sha256").update(url).digest("hex") + ".img");
      if (!await access(dest).then(() => true, () => false)) {
        if (soloCache) continue;
        const response = await fetch(url, {redirect: "error", signal: AbortSignal.timeout(12000)});
        if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) throw new Error("Imagen inaccesible " + response.status);
        const image = await sharp(Buffer.from(await response.arrayBuffer())).rotate()
          .resize({width: 2000, height: 2000, fit: "inside", withoutEnlargement: true})
          .jpeg({quality: 88}).toBuffer();
        await writeFile(dest, image);
      }
      paths.set(url, dest);
    } catch (e) { errors.set(url, String(e)); }
    }
  }
  await Promise.all([prepareImages(), prepareImages(), prepareImages()]);
  const remaining = [...new Set(paths.values())];
  console.log("Imágenes para lectura:", remaining.length, "URLs inaccesibles:", errors.size);
  const readings = new Map<string, Ocr>();
  async function worker() {
    const proc = spawn(reader, [], {stdio: ["pipe", "pipe", "inherit"]});
    const stopped = new Promise<void>((ok, fail) => {
      proc.on("error", fail);
      proc.on("close", code => code === 0 ? ok() : fail(new Error("OCR terminó con código " + code)));
    });
    const replies = createInterface({input: proc.stdout})[Symbol.asyncIterator]();
    try {
      let path: string | undefined;
      while ((path = remaining.pop()) !== undefined) {
        const entry = resolve(cache, createHash("sha256").update(path).digest("hex") + ".json");
        let result: Ocr;
        try { result = JSON.parse(await readFile(entry, "utf8")); }
        catch {
          if (soloCache) continue;
          proc.stdin.write(path + "\n");
          const line = await replies.next();
          if (line.done) throw new Error("OCR interrumpido");
          result = JSON.parse(line.value);
          if (result.ruta !== path) throw new Error("OCR no corresponde a la imagen");
          if (!result.error) await writeFile(entry, JSON.stringify(result));
        }
        readings.set(path, result);
        if (readings.size % 500 === 0) console.log("Imágenes procesadas:", readings.size);
      }
    } finally { proc.stdin.end(); await stopped; }
  }
  await Promise.all([worker(), worker()]);
  const enriched = rows.map(row => {
    const candidate = byId.get(row.idERP);
    const local = candidate?.code === row.sku ? candidate : null;
    const cat = STOREFRONT_CATEGORIES.find(c => c[0] === row.categoriaPropuesta);
    const reading = readings.get(paths.get(row.imagenERP ?? "") ?? "");
    const lines = reading?.lineas ?? [];
    const categoryName = categoryNames.get(row.categoriaIdERP ?? "");
    const base = [row.sku, row.titulo, categoryName].filter(Boolean).join(" - ") + " - ";
    const suffix = row.descripcionERP.startsWith(base) ? row.descripcionERP.slice(base.length).trim().toUpperCase() : "";
    return { ...row, categoriaActualERP: categoryName ?? null,
      valorMarcaDescripcionERP: brandNames.has(suffix) ? suffix : null,
      familiaPropuesta: STOREFRONT_FAMILIES.find(f => f[0] === cat?.[2])?.[1] ?? null,
      categoriaLegible: cat?.[1] ?? null, marcaFichaLocal: local?.brand ?? null,
      especificacionesFichaLocal: local?.specifications ?? [], textoTecnicoFichaLocal: local?.technicalSpecs ?? null,
      estadoImagen: !row.imagenERP ? "sin imagen útil" : errors.has(row.imagenERP) ? "inaccesible" : !reading ? "lectura pendiente" : reading.error ? "error de lectura" : lines.length ? "texto OCR por revisar" : "sin texto reconocido",
      incidenciaImagen: errors.get(row.imagenERP ?? "") ?? reading?.error ?? null,
      textoEmpaqueOCR: lines, atributosCandidatosOCR: extractCatalogTechnicalAttributes(lines.join(" ")),
    };
  });
  await writeFile(output, JSON.stringify(enriched, null, 2), {flag: "wx", mode: 0o600});
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
