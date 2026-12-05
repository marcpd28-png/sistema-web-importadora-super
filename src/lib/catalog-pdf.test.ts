import assert from "node:assert/strict";
import test from "node:test";

import sharp from "sharp";
import {
  CatalogPdfImageCoverageError,
  CatalogPdfSizeLimitError,
  catalogProductImageUrls,
  isGeneralCatalogRequest,
  isCatalogImagePlaceholder,
  isProjectorCatalogRequest,
  loadCatalogImagesStrict,
  parseAiRobotCatalogRequest,
  parseCatalogRequest,
  parseSecurityCameraPurchaseCatalogRequest,
  prepareCatalogImage,
  splitCatalogItemsByRenderedSize,
} from "@/lib/catalog-pdf";
import { catalogPresentationGroup } from "@/lib/catalog-query";

test("detecta solicitudes del catálogo general aunque usen lenguaje cortés", () => {
  assert.equal(isGeneralCatalogRequest("¿Me podría brindar el catálogo?"), true);
  assert.equal(isGeneralCatalogRequest("Quiero el catálogo completo, por favor"), true);
  assert.equal(isGeneralCatalogRequest("Hola quiero consultar por el catálogo"), true);
  assert.equal(isGeneralCatalogRequest("¿Dónde veo el catálogo virtual?"), true);
  assert.equal(isGeneralCatalogRequest("Pásame el link del catálogo online"), true);
  assert.equal(isGeneralCatalogRequest("Hola buenos días me podría enviar su catálogo por favor"), true);
  assert.equal(isGeneralCatalogRequest("Hola catalgo virtual"), true);
  assert.equal(isGeneralCatalogRequest("Me mandas el catalog online"), true);
  assert.equal(isGeneralCatalogRequest("¿Tienen catálogo de parlantes JBL?"), false);
});

test("detecta solicitudes explícitas del catálogo de proyectores", () => {
  assert.equal(isProjectorCatalogRequest("Hola, catálogo de proyectores"), true);
  assert.equal(isProjectorCatalogRequest("CATALOGO PROYECTOR"), true);
  assert.equal(isProjectorCatalogRequest("¿Me mandas el catálogo de proyectores?"), true);
});

test("acepta plural y errores frecuentes al pedir catálogos por categoría y marca", () => {
  assert.deepEqual(parseCatalogRequest("catalogos audifonos jbl")?.terms, ["audifonos", "jbl"]);
  assert.deepEqual(parseCatalogRequest("Catálogo de parlantes JBL")?.terms, ["parlantes", "jbl"]);
  assert.deepEqual(parseCatalogRequest("Catálogo de ventiladores")?.terms, ["ventiladores"]);
  assert.deepEqual(parseCatalogRequest("Catálogo de celulares")?.terms, ["celulares"]);
  assert.deepEqual(parseCatalogRequest("catalgoo de audifonos")?.terms, ["audifonos"]);
  assert.deepEqual(parseCatalogRequest("cataglafo audifonos jbl")?.terms, ["audifonos", "jbl"]);
  assert.deepEqual(parseCatalogRequest("Hola catálogo de parlantes")?.terms, ["parlantes"]);
  assert.deepEqual(parseCatalogRequest("cata parlantes")?.terms, ["parlantes"]);
  assert.deepEqual(parseCatalogRequest("catallgos específicos de parlantes")?.terms, ["parlantes"]);
});

test("reconoce una compra plural de cámaras de seguridad como catálogo dedicado", () => {
  const request = parseSecurityCameraPurchaseCatalogRequest("Quisiera adquirir cámaras de seguridad");

  assert.deepEqual(request, {
    terms: ["camaras", "seguridad"],
    slug: "camaras-seguridad",
    title: "CATÁLOGO DE CÁMARAS DE SEGURIDAD",
    source: "security-camera-purchase",
  });
  assert.equal(parseSecurityCameraPurchaseCatalogRequest("Quisiera adquirir una cámara de seguridad"), null);
  assert.equal(parseSecurityCameraPurchaseCatalogRequest("¿Instalan cámaras de seguridad?"), null);
  assert.equal(parseSecurityCameraPurchaseCatalogRequest("Quisiera adquirir cámaras para fotos"), null);
});

test("reconoce robots con IA y modelos de compañía como una familia visual", () => {
  assert.deepEqual(parseAiRobotCatalogRequest("Precios de sus robots con IA como el EMO"), {
    terms: ["robot", "inteligente"],
    slug: "robots-ia",
    title: "CATÁLOGO DE ROBOTS CON IA",
  });
  assert.deepEqual(parseAiRobotCatalogRequest("¿Tienen robot inteligente EMO?" )?.terms, ["robot", "inteligente"]);
  assert.deepEqual(parseCatalogRequest("Catálogo de robots con inteligencia artificial")?.terms, ["robot", "inteligente"]);
  assert.equal(parseAiRobotCatalogRequest("Precio de robot vacuum"), null);
});

test("ordena el catálogo amplio de ventiladores por tipo de producto", () => {
  const terms = parseCatalogRequest("Catálogo de ventiladores")!.terms;
  assert.equal(catalogPresentationGroup({ name: "VENTILADOR INDUSTRIAL 320W" }, terms)?.label, "VENTILADORES GENERALES");
  assert.equal(catalogPresentationGroup({ name: "MINI VENTILADOR PORTÁTIL" }, terms)?.label, "VENTILADORES DE MESA Y PORTÁTILES");
  assert.equal(catalogPresentationGroup({ name: "VENTILADOR PARA AUTO" }, terms)?.label, "VENTILADORES PARA AUTO");
  assert.equal(catalogPresentationGroup({ name: "SOPORTE CON VENTILADOR PARA LAPTOP", category: "ACCESORIOS PARA CELULARES" }, terms)?.label, "VENTILADORES Y COOLERS PARA LAPTOP");
  assert.equal(catalogPresentationGroup({ name: "COOLER PARA CELULAR" }, terms)?.label, "VENTILADORES Y COOLERS PARA CELULAR");
  assert.equal(catalogPresentationGroup({ name: "FOCO VENTILADOR" }, terms)?.label, "FOCOS Y CALEFACTORES CON VENTILADOR");
});

test("excluye el placeholder de ERP y conserva una foto real alternativa", () => {
  const placeholder = "https://original.negocioserp.com/logo/imagen-no-disponible.jpg";
  assert.equal(isCatalogImagePlaceholder(placeholder), true);
  assert.equal(isCatalogImagePlaceholder("/uploads/products/celular-real.webp"), false);
  assert.deepEqual(catalogProductImageUrls({
    localImageUrl: null,
    media: [{ url: placeholder }, { url: "/uploads/products/celular-real.webp" }],
    sourceImageUrl: placeholder,
    imageUrl: placeholder,
  }), ["/uploads/products/celular-real.webp"]);
  assert.deepEqual(catalogProductImageUrls({
    localImageUrl: null,
    media: [],
    sourceImageUrl: placeholder,
    imageUrl: placeholder,
  }), []);
});

test("quita márgenes transparentes sin convertir la foto rectangular en un cuadrado", async () => {
  const source = await sharp({ create: { width: 200, height: 400, channels: 4, background: "#2320DA" } })
    .extend({ top: 100, bottom: 100, left: 200, right: 200, background: { r: 255, g: 255, b: 255, alpha: 0 } })
    .png().toBuffer();
  const image = await prepareCatalogImage(source);
  const metadata = await sharp(image).metadata();
  assert.equal(metadata.width, 200);
  assert.equal(metadata.height, 400);
  assert.equal(metadata.format, "jpeg");
});

test("conserva la orientación y admite fotos uniformes o de menos de tres píxeles", async () => {
  const rotated = await sharp({ create: { width: 80, height: 40, channels: 3, background: "#224466" } })
    .jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const upright = await sharp(await prepareCatalogImage(rotated)).metadata();
  assert.deepEqual([upright.width, upright.height], [40, 80]);
  const strip = await sharp({ create: { width: 2, height: 8, channels: 4, background: "#ffffff" } }).png().toBuffer();
  const small = await sharp(await prepareCatalogImage(strip)).metadata();
  assert.deepEqual([small.format, small.width, small.height], ["jpeg", 2, 8]);
});

test("no intercepta consultas comunes ni catálogos de otra categoría", () => {
  assert.equal(isProjectorCatalogRequest("¿Qué proyectores tienes?"), false);
  assert.equal(isProjectorCatalogRequest("Catálogo de cámaras"), false);
  assert.equal(isProjectorCatalogRequest("Hola"), false);
});

test("divide por bytes sin cambiar el orden ni perder productos", async () => {
  const parts = await splitCatalogItemsByRenderedSize(
    ["A", "B", "C", "D", "E"],
    async (items) => Buffer.alloc(items.length * 10),
    20,
  );

  assert.deepEqual(parts.map((part) => part.items), [["A", "B"], ["C"], ["D", "E"]]);
  assert.deepEqual(parts.flatMap((part) => part.items), ["A", "B", "C", "D", "E"]);
  assert.ok(parts.every((part) => part.pdf.byteLength <= 20));
  await assert.rejects(
    () => splitCatalogItemsByRenderedSize(["demasiado-grande"], async () => Buffer.alloc(21), 20),
    CatalogPdfSizeLimitError,
  );
});

test("nunca omite un producto cuya foto real no pueda cargarse", async () => {
  const base = {
    name: "Producto de prueba",
    imageUrls: ["/uploads/products/prueba.jpg"],
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    unitPrice: 10,
    wholesalePrice: null,
    wholesaleMinQty: 1,
  };
  const products = [
    { ...base, id: "1", code: "UNO" },
    { ...base, id: "2", code: "DOS" },
  ];

  await assert.rejects(
    () => loadCatalogImagesStrict(products, async (product) => {
      if (product.code === "DOS") throw new Error("image unavailable");
      return Buffer.from("real-image-bytes");
    }),
    (error: unknown) => error instanceof CatalogPdfImageCoverageError && error.productCodes.join(",") === "DOS",
  );
});
