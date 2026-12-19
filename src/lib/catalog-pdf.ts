import { catalogPresentationGroup, findAllCatalogProductIds, normalizeProductQuery, productQueryTerms } from "./catalog-query";
import { cachedCatalogPhoto, currentCatalogSelection } from "./catalog-pdf-cache";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import PDFDocument from "pdfkit";
import sharp from "sharp";

import { prisma } from "@/lib/prisma";
import { buildPublicUrl } from "@/lib/site-url";
import { getCatalogRequestScope } from "@/lib/catalog-intent";

const CATALOG_DIRECTORY = path.join(process.cwd(), "public", "uploads", "catalogs");
const MAX_REMOTE_IMAGE_BYTES = 12 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 12_000;
const BRAND_PRIMARY = "#2320DA";
/** Leave headroom below Telegram's 20 MB URL-download ceiling so the same
 * PDF part can be delivered through every supported document channel. */
export const MAX_CATALOG_PDF_BYTES = 18 * 1024 * 1024;

/** Channel adapters can request a smaller, independently complete bundle.
 * The default remains Telegram-safe; callers can only lower this limit. */
export type CatalogPdfBundleOptions = {
  maxBytes?: number;
};

export type CatalogProductImage = {
  id: string;
  name: string;
  code: string;
  category?: string | null;
  /** Human-facing section label shown on every product page when relevant. */
  catalogGroup?: string;
  /** Stable order for sections; omitted for ordinary, ungrouped catalogues. */
  catalogGroupOrder?: number;
  imageUrls: string[];
  updatedAt: Date;
  unitPrice: unknown;
  wholesalePrice: unknown;
  wholesaleMinQty: number;
};

export type GeneratedCatalogPdf = {
  absoluteUrl: string;
  filename: string;
  generated: boolean;
  productCount: number;
  relativeUrl: string;
  sizeBytes: number;
};

/** Ordered documents for a complete requested collection. The caller must
 * deliver every entry in order; `documents` is never a best-effort subset. */
export type GeneratedCatalogPdfBundle = {
  documents: GeneratedCatalogPdf[];
  productCount: number;
};

const inFlightCatalogBundles = new Map<string, Promise<GeneratedCatalogPdfBundle>>();

export class CatalogPdfSizeLimitError extends Error {
  constructor() {
    super("El catálogo excede el tamaño máximo para enviarlo como un solo PDF.");
    this.name = "CatalogPdfSizeLimitError";
  }
}

/** Raised instead of making a partial catalogue when a matching product has
 * no usable, real product photo. The caller can then link the web catalogue or
 * involve an adviser without claiming that the PDF is complete. */
export class CatalogPdfImageCoverageError extends Error {
  readonly productCodes: string[];

  constructor(products: Array<Pick<CatalogProductImage, "code">>) {
    const productCodes = products.map((product) => product.code);
    super(`No se pudo cargar una foto real para: ${productCodes.join(", ")}.`);
    this.name = "CatalogPdfImageCoverageError";
    this.productCodes = productCodes;
  }
}

/** A stock/visibility change during generation must invalidate the request;
 * emitting only the surviving rows would otherwise silently truncate it. */
export class CatalogPdfProductCoverageError extends Error {
  readonly productIds: string[];

  constructor(productIds: string[]) {
    super("Los productos del catálogo cambiaron mientras se preparaba el PDF.");
    this.name = "CatalogPdfProductCoverageError";
    this.productIds = productIds;
  }
}

export function isProjectorCatalogRequest(content: string) {
  return parseCatalogRequest(content)?.terms.some((term) => /^proyector(?:es)?$/.test(term)) ?? false;
}

export type CatalogRequest = {
  slug: string;
  title: string;
  terms: string[];
  /** The customer asked to buy a whole product family without naming the
   * catalogue. This is kept on the trusted request so wording can describe
   * the automatic PDF delivery accurately. */
  source?: "security-camera-purchase";
};

const SECURITY_CAMERA_PURCHASE_WORDS = new Set([
  "adquirir",
  "adquiere",
  "adquirirlas",
  "comprar",
  "compra",
  "comprarlas",
  "quiero",
  "quisiera",
  "deseo",
  "necesito",
  "busco",
]);

/**
 * A plural purchase request for security cameras is a request to browse the
 * category, not a request for one particular camera. Send its complete PDF
 * even when the customer does not know to ask for a "catálogo" explicitly.
 *
 * This stays intentionally narrow: a singular camera, a photo/video camera,
 * or a technical/support question keeps the normal product-search flow.
 */
export function parseSecurityCameraPurchaseCatalogRequest(content: string): CatalogRequest | null {
  const words = normalizeProductQuery(content).split(/\s+/).filter(Boolean);
  const hasPluralCamera = words.includes("camaras");
  const hasSecurity = words.includes("seguridad");
  const hasPurchaseIntent = words.some((word) => SECURITY_CAMERA_PURCHASE_WORDS.has(word));

  if (!hasPluralCamera || !hasSecurity || !hasPurchaseIntent) return null;

  return {
    terms: ["camaras", "seguridad"],
    slug: "camaras-seguridad",
    title: "CATÁLOGO DE CÁMARAS DE SEGURIDAD",
    source: "security-camera-purchase",
  };
}

/**
 * Treat requests for companion/AI robots as a catalogue family, even when a
 * customer asks for a price rather than using the word “catálogo”.  “IA” is a
 * capability, not a reliable ERP search term; retaining it in the query made
 * a real robot such as EMO disappear from the visual product response.
 *
 * This deliberately requires either the AI wording or a companion robot
 * model. A generic request for a robot vacuum keeps the normal single-product
 * search flow.
 */
export function parseAiRobotCatalogRequest(content: string): CatalogRequest | null {
  const words = normalizeProductQuery(content).split(/\s+/).filter(Boolean);
  const mentionsRobot = words.some((word) => /^(?:robot|robots)$/.test(word));
  const mentionsCompanionModel = words.some((word) => /^(?:emo|eilike?|loona|aibi)$/.test(word));
  const mentionsAi = /\binteligencia artificial\b/.test(words.join(" ")) || words.some((word) => /^(?:ia|ai|inteligente|inteligentes|companion|companero|companera)$/.test(word));

  if (!(mentionsCompanionModel || (mentionsRobot && mentionsAi))) return null;

  return {
    terms: ["robot", "inteligente"],
    slug: "robots-ia",
    title: "CATÁLOGO DE ROBOTS CON IA",
  };
}

function catalogScope(content: string): string | null {
  const scope = getCatalogRequestScope(content);
  if (scope === null) return null;
  return scope
    .split(/\s+/)
    .filter((word) => !["escoger", "escogerm", "elegir", "todo", "todos", "completa"].includes(word))
    .join(" ");
}
export function isGeneralCatalogRequest(content: string) {
  const scope = catalogScope(content);
  return scope !== null && productQueryTerms(scope).length === 0;
}
export function parseCatalogRequest(content: string): CatalogRequest | null {
  const scope = catalogScope(content);
  if (scope === null) return null;
  const robots = parseAiRobotCatalogRequest(scope);
  if (robots) return robots;
  const terms = productQueryTerms(scope);
  if (!terms.length) return null;
  return { terms, slug: terms.join("-").slice(0, 80), title: "CATÁLOGO DE " + terms.join(" ").toUpperCase() };
}

type ProductWithCatalogImageFields = {
  id: string;
  name: string;
  code: string;
  category: string | null;
  imageUrl: string | null;
  localImageUrl: string | null;
  media: Array<{ url: string }>;
  sourceImageUrl: string | null;
  updatedAt: Date;
  unitPrice: unknown;
  wholesalePrice: unknown;
  wholesaleMinQty: number;
};

/**
 * ERP uses a real, decodable JPEG for records without a photo. It must never
 * count as a product photo just because image processing can open the file.
 * Match the stable placeholder filenames, rather than a broad host rule, so
 * a legitimate supplier photo can still be used as a fallback.
 */
export function isCatalogImagePlaceholder(imageUrl: string) {
  try {
    const parsed = new URL(imageUrl, "https://tiendavirtualsuper.com");
    const filename = decodeURIComponent(parsed.pathname.split("/").pop() ?? "").toLowerCase();
    return /(?:^|[-_.])(?:imagen[-_ ]?no[-_ ]?disponible|sin[-_ ]?imagen|image[-_ ]?not[-_ ]?available|no[-_ ]?image|noimage|placeholder)(?:[-_.]|$)/.test(filename);
  } catch {
    // An invalid URL is left to the strict image loader, which will reject it
    // rather than risk silently treating it as a usable product photo.
    return false;
  }
}

export function catalogProductImageUrls(product: Pick<ProductWithCatalogImageFields, "localImageUrl" | "media" | "sourceImageUrl" | "imageUrl">) {
  return Array.from(
    new Set(
      [
        product.localImageUrl,
        ...product.media.map((media) => media.url),
        product.sourceImageUrl,
        product.imageUrl,
      ].filter((value): value is string => typeof value === "string" && Boolean(value.trim()) && !isCatalogImagePlaceholder(value.trim())),
    ),
  );
}

function toCatalogProductImage(product: ProductWithCatalogImageFields): CatalogProductImage {
  const imageUrls = catalogProductImageUrls(product);

  return { ...product, imageUrls };
}

async function findProjectorImages(): Promise<CatalogProductImage[]> {
  const products = await prisma.product.findMany({
    where: {
      isVisible: true,
      stockUnits: { gt: 0 },
      OR: [
        { name: { contains: "proyector", mode: "insensitive" } },
        { category: { contains: "proyector", mode: "insensitive" } },
        { description: { contains: "proyector", mode: "insensitive" } },
      ],
    },
    orderBy: [{ isFeatured: "desc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      code: true,
      category: true,
      imageUrl: true,
      localImageUrl: true,
      media: {
        orderBy: { sortOrder: "asc" },
        select: { url: true },
      },
      sourceImageUrl: true,
      updatedAt: true,
      unitPrice: true, wholesalePrice: true, wholesaleMinQty: true,
    },
  });

  // A visual catalogue must never include a known no-image placeholder. Rows
  // with no remaining real-photo candidate are intentionally left out; the
  // strict preflight still prevents broken candidate URLs from producing an
  // incomplete or blank page.
  return products.map(toCatalogProductImage).filter((product) => product.imageUrls.length > 0);
}

async function findCatalogImages(terms: string[]): Promise<CatalogProductImage[]> {
  // Chat result lists have a display limit. A PDF request is a completeness
  // contract, so it deliberately loads every currently eligible match.
  const ids = await currentCatalogSelection(terms.join(" "), findAllCatalogProductIds);
  if (!ids.length) return [];
  const products = await prisma.product.findMany({
    where: { id: { in: ids }, isVisible: true, stockUnits: { gt: 0 }, unitPrice: { gt: 0 } },
    orderBy: [{ isFeatured: "desc" }, { name: "asc" }],
    select: {
      id: true, name: true, code: true, category: true, imageUrl: true, localImageUrl: true,
      media: { orderBy: { sortOrder: "asc" }, select: { url: true } },
      sourceImageUrl: true, updatedAt: true,
      unitPrice: true, wholesalePrice: true, wholesaleMinQty: true,
    },
  });

  const byId = new Map(products.map((product) => [product.id, toCatalogProductImage(product)]));
  const missingProductIds = ids.filter((id) => !byId.has(id));
  if (missingProductIds.length) throw new CatalogPdfProductCoverageError(missingProductIds);

  // Reapply the identity-search order, then place broad fan catalogues into
  // meaningful sections. The manifest later checks this exact sequence,
  // which prevents duplicated or omitted pages between parts.
  return ids.flatMap((id) => {
    const product = byId.get(id)!;
    // Products without a real photo are not catalogued: a visual PDF is more
    // useful without a "sin imagen" card than with every sellable row.
    if (!product.imageUrls.length) return [];
    const group = catalogPresentationGroup(product, terms);
    return [group
      ? { ...product, catalogGroup: group.label, catalogGroupOrder: group.order }
      : product];
  }).sort((left, right) => {
    const groupOrder = (left.catalogGroupOrder ?? 0) - (right.catalogGroupOrder ?? 0);
    if (groupOrder) return groupOrder;
    const groupLabel = (left.catalogGroup ?? "").localeCompare(right.catalogGroup ?? "", "es");
    if (groupLabel) return groupLabel;
    return left.name.localeCompare(right.name, "es") || left.id.localeCompare(right.id);
  });
}

function getCatalogFingerprint(products: CatalogProductImage[]) {
  return createHash("sha256")
    .update("large-product-page-v6-fast-jpeg-current-prices")
    .update(
      JSON.stringify(
        products.map((product) => [
          product.id,
          product.name,
          product.code,
          product.category,
          product.catalogGroup,
          product.catalogGroupOrder,
          product.imageUrls,
          product.updatedAt.toISOString(),
          product.unitPrice,
          product.wholesalePrice,
          product.wholesaleMinQty,
        ]),
      ),
    )
    .digest("hex")
    .slice(0, 16);
}

function resolveLocalImagePath(imageUrl: string) {
  if (!imageUrl.startsWith("/uploads/")) {
    return null;
  }

  const relativePath = imageUrl.slice("/uploads/".length);
  const resolvedPath = path.resolve(process.cwd(), "public", "uploads", relativePath);
  const uploadRoot = path.resolve(process.cwd(), "public", "uploads");

  return resolvedPath.startsWith(`${uploadRoot}${path.sep}`) ? resolvedPath : null;
}

export async function loadCatalogImage(imageUrl: string) {
  const localPath = resolveLocalImagePath(imageUrl);
  let source: Buffer;

  if (localPath) {
    source = await readFile(localPath);
  } else {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), IMAGE_TIMEOUT_MS);

    try {
      const response = await fetch(imageUrl, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`Image request failed with HTTP ${response.status}`);
      }

      const contentLength = Number(response.headers.get("content-length") ?? 0);
      if (contentLength > MAX_REMOTE_IMAGE_BYTES) {
        throw new Error("Remote image is too large");
      }

      source = Buffer.from(await response.arrayBuffer());
      if (source.byteLength > MAX_REMOTE_IMAGE_BYTES) {
        throw new Error("Remote image is too large");
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  return cachedCatalogPhoto(source, prepareCatalogImage);
}

export async function prepareCatalogImage(source: Buffer) {
  // Orient and composite before detecting margins. Pass pixels directly to
  // the encoder so we decode the source once and never encode intermediate PNGs.
  const { data, info } = await sharp(source).rotate().flatten({ background: "#FFFFFF" })
    .removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const encode = (trim: boolean) => {
    const image = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
    if (trim) image.trim({ background: "#FFFFFF", threshold: 8, lineArt: true });
    return image.resize({ width: 1800, height: 2200, fit: "inside", withoutEnlargement: true })
      .withIccProfile("srgb").jpeg({ quality: 90 }).toBuffer();
  };
  if (info.width < 3 || info.height < 3) return encode(false);
  return encode(true).catch(() => encode(false));
}

async function loadFirstAvailableImage(product: CatalogProductImage) {
  for (const imageUrl of product.imageUrls) {
    try {
      return await loadCatalogImage(imageUrl);
    } catch {
      // Try the next stored source for this product.
    }
  }

  throw new Error(`No available image for product ${product.id}`);
}

export type LoadedCatalogProductImage = CatalogProductImage & { image: Buffer };

/**
 * Load a real photo for every selected product before rendering any page. A
 * fallback source on the same product is fine, but dropping a failed product
 * is not: callers either receive complete coverage or an explicit error.
 */
export async function loadCatalogImagesStrict(
  products: CatalogProductImage[],
  imageLoader: (product: CatalogProductImage) => Promise<Buffer> = loadFirstAvailableImage,
): Promise<LoadedCatalogProductImage[]> {
  const loaded: Array<LoadedCatalogProductImage | undefined> = new Array(products.length);
  const missing: CatalogProductImage[] = [];

  // Keep decoding bounded while retaining the source order exactly.
  for (let index = 0; index < products.length; index += 4) {
    const batch = products.slice(index, index + 4);
    const results = await Promise.allSettled(batch.map(imageLoader));

    results.forEach((result, batchIndex) => {
      const product = batch[batchIndex];
      if (result.status === "fulfilled") {
        loaded[index + batchIndex] = { ...product, image: result.value };
      } else {
        missing.push(product);
      }
    });
  }

  if (missing.length) throw new CatalogPdfImageCoverageError(missing);
  return loaded as LoadedCatalogProductImage[];
}

export type RenderedCatalogPdfPart<T> = {
  items: T[];
  pdf: Buffer;
};

/**
 * Render-and-split recursively instead of guessing based on number of pages.
 * Image compression varies significantly, so byte size is the only reliable
 * Telegram-safe boundary. The returned parts retain the original item order.
 */
export async function splitCatalogItemsByRenderedSize<T>(
  items: T[],
  render: (items: T[]) => Promise<Buffer>,
  maxBytes = MAX_CATALOG_PDF_BYTES,
): Promise<Array<RenderedCatalogPdfPart<T>>> {
  if (!Number.isFinite(maxBytes) || maxBytes < 1) throw new RangeError("maxBytes must be positive");
  if (!items.length) return [];

  const pdf = await render(items);
  if (pdf.byteLength <= maxBytes) return [{ items, pdf }];
  if (items.length === 1) throw new CatalogPdfSizeLimitError();

  const midpoint = Math.ceil(items.length / 2);
  // Rendering can hold several full-page image buffers in memory. Split
  // sequentially so an unusually large category cannot fan out into dozens
  // of simultaneous PDFKit jobs.
  const first = await splitCatalogItemsByRenderedSize(items.slice(0, midpoint), render, maxBytes);
  const second = await splitCatalogItemsByRenderedSize(items.slice(midpoint), render, maxBytes);
  return [...first, ...second];
}

export function renderCatalogImagePdf(images: { image: Buffer; name: string; code: string; catalogGroup?: string; unitPrice?: unknown; wholesalePrice?: unknown; wholesaleMinQty?: number }[], title = "CATÁLOGO DE PRODUCTOS") {
  return new Promise<Buffer>((resolve, reject) => {
    const document = new PDFDocument({
      autoFirstPage: false,
      bufferPages: true,
      compress: true,
      info: {
        Author: "Importaciones Super",
        Creator: "Tienda Virtual Importaciones Super",
        Subject: "Catálogo visual de productos",
        Title: title,
      },
      margin: 0,
      size: "A4",
    });
    const chunks: Buffer[] = [];

    document.on("data", (chunk: Buffer) => chunks.push(chunk));
    document.on("error", reject);
    document.on("end", () => resolve(Buffer.concat(chunks)));

    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const marginX = 36;
    const imageWidth = pageWidth - marginX * 2;

    images.forEach((product, index) => {
      document.addPage({ margin: 0, size: "A4" });
      document
        .fillColor(BRAND_PRIMARY)
        .font("Helvetica-Bold")
        .fontSize(23)
        .text(title, marginX, 30, {
          align: "center",
          width: imageWidth,
        });
      const group = product.catalogGroup?.trim();
      const headerHeight = group ? 96 : 82;
      if (group) {
        document.fillColor("#17172B").font("Helvetica-Bold").fontSize(10)
          .text(group, marginX, 62, { align: "center", width: imageWidth });
      }
      document.moveTo(marginX, group ? 80 : 66).lineTo(pageWidth - marginX, group ? 80 : 66)
        .lineWidth(2).strokeColor(BRAND_PRIMARY).stroke();
      document.fillColor("#555555").font("Helvetica").fontSize(8).text("Imagen referencial. Consulta los precios vigentes al pie de esta página.", marginX, group ? 85 : 71, { width: imageWidth, align: "center" });
      document.image(product.image, marginX, headerHeight, {
        align: "center",
        fit: [imageWidth, group ? 541 : 555],
        valign: "center",
      });
      document.fillColor("#17172B").font("Helvetica-Bold").fontSize(17);
      let nameSize = 17;
      while (document.heightOfString(product.name, { width: imageWidth }) > 56 && nameSize > 11) {
        document.fontSize(--nameSize);
      }
      document.text(product.name, marginX, 653, { width: imageWidth, align: "center" });
      document.fillColor(BRAND_PRIMARY).font("Helvetica-Bold").fontSize(15)
        .text(`Código: ${product.code}`, marginX, 715, { width: imageWidth, align: "center" });
      if (Number(product.unitPrice) > 0) {
        document.fillColor("#17172B").font("Helvetica-Bold").fontSize(14).text(`Precio vigente: S/ ${Number(product.unitPrice).toFixed(2)}`, marginX, 744, { width: imageWidth, align: "center" });
        if (Number(product.wholesalePrice) > 0) document.font("Helvetica").fontSize(12).text(`Mayorista desde ${product.wholesaleMinQty} unidades: S/ ${Number(product.wholesalePrice).toFixed(2)}`, marginX, 766, { width: imageWidth, align: "center" });
      }
      document.fillColor("#666666").font("Helvetica").fontSize(9)
        .text(`${index + 1} / ${images.length}`, marginX, pageHeight - 28, { width: imageWidth, align: "center" });
    });

    document.end();
  });
}

type CatalogBundleManifestPart = {
  filename: string;
  productCount: number;
  productIds: string[];
  sizeBytes: number;
};

type CatalogBundleManifest = {
  version: 1;
  productIds: string[];
  parts: CatalogBundleManifestPart[];
};

function hasExactOrder(actual: string[], expected: string[]) {
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

function catalogBundleBaseFilename(slug: string, fingerprint: string) {
  return `catalogo-${slug}-${fingerprint}`;
}

function catalogBundleMaxBytes(options: CatalogPdfBundleOptions | undefined) {
  const value = options?.maxBytes ?? MAX_CATALOG_PDF_BYTES;
  if (!Number.isInteger(value) || value < 1 || value > MAX_CATALOG_PDF_BYTES) {
    throw new RangeError("El límite del catálogo no es válido.");
  }
  return value;
}

function catalogPartFilename(baseFilename: string, index: number, total: number) {
  if (total === 1) return `${baseFilename}.pdf`;
  const width = String(total).length;
  return `${baseFilename}-parte-${String(index + 1).padStart(width, "0")}-de-${total}.pdf`;
}

function catalogDocument(filename: string, productCount: number, sizeBytes: number, generated: boolean): GeneratedCatalogPdf {
  const relativeUrl = `/uploads/catalogs/${filename}`;
  return {
    absoluteUrl: buildPublicUrl(relativeUrl),
    filename,
    generated,
    productCount,
    relativeUrl,
    sizeBytes,
  };
}

function isCatalogBundleManifest(value: unknown): value is CatalogBundleManifest {
  if (!value || typeof value !== "object") return false;
  const manifest = value as Partial<CatalogBundleManifest>;
  return manifest.version === 1 && Array.isArray(manifest.productIds) && Array.isArray(manifest.parts);
}

async function readCachedCatalogBundle(
  products: CatalogProductImage[],
  slug: string,
  fingerprint: string,
  maxBytes: number,
): Promise<GeneratedCatalogPdfBundle | null> {
  const baseFilename = catalogBundleBaseFilename(slug, fingerprint);
  const manifestPath = path.join(CATALOG_DIRECTORY, `${baseFilename}.json`);
  const productIds = products.map((product) => product.id);

  try {
    const parsed = JSON.parse(await readFile(manifestPath, "utf8")) as unknown;
    if (!isCatalogBundleManifest(parsed) || !hasExactOrder(parsed.productIds, productIds) || !parsed.parts.length) return null;

    const cachedProductIds: string[] = [];
    const documents: GeneratedCatalogPdf[] = [];
    for (let index = 0; index < parsed.parts.length; index += 1) {
      const part = parsed.parts[index];
      const expectedFilename = catalogPartFilename(baseFilename, index, parsed.parts.length);
      if (
        part.filename !== expectedFilename ||
        !Array.isArray(part.productIds) ||
        !Number.isInteger(part.productCount) ||
        part.productCount !== part.productIds.length ||
        !Number.isInteger(part.sizeBytes) ||
        part.sizeBytes < 1
      ) return null;

      const outputPath = path.resolve(CATALOG_DIRECTORY, part.filename);
      if (path.dirname(outputPath) !== path.resolve(CATALOG_DIRECTORY)) return null;
      const fileStats = await stat(outputPath);
      if (!fileStats.isFile() || fileStats.size !== part.sizeBytes || fileStats.size > maxBytes) return null;

      cachedProductIds.push(...part.productIds);
      documents.push(catalogDocument(part.filename, part.productCount, fileStats.size, false));
    }

    if (!hasExactOrder(cachedProductIds, productIds)) return null;
    return { documents, productCount: productIds.length };
  } catch {
    return null;
  }
}

async function writeAtomically(outputPath: string, contents: Buffer | string) {
  const temporaryPath = `${outputPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, contents, { flag: "wx" });
    // Part files are deterministic. A process can die after writing one part
    // but before it publishes the manifest; the next generation replaces that
    // orphan atomically. The manifest is the only cache entry readers trust.
    await rename(temporaryPath, outputPath);
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
}

async function createCatalogPdfBundle(
  products: CatalogProductImage[],
  slug: string,
  title: string,
  fingerprint: string,
  sharedFingerprint: string,
  maxBytes: number,
): Promise<GeneratedCatalogPdfBundle> {
  await mkdir(CATALOG_DIRECTORY, { recursive: true });

  // Web and Messenger share the same verified pages when they fit both limits.
  // Keep the per-limit manifest for collections that actually need splitting.
  const cached = await readCachedCatalogBundle(products, slug, sharedFingerprint, maxBytes);
  if (cached) return cached;
  if (fingerprint !== sharedFingerprint) {
    const split = await readCachedCatalogBundle(products, slug, fingerprint, maxBytes);
    if (split) return split;
  }

  const images = await loadCatalogImagesStrict(products);
  const renderedParts = await splitCatalogItemsByRenderedSize(
    images,
    (part) => renderCatalogImagePdf(part, title),
    maxBytes,
  );
  if (!renderedParts.length) throw new CatalogPdfProductCoverageError(products.map((product) => product.id));

  const productIds = products.map((product) => product.id);
  const renderedProductIds = renderedParts.flatMap((part) => part.items.map((product) => product.id));
  if (!hasExactOrder(renderedProductIds, productIds)) {
    throw new CatalogPdfProductCoverageError(productIds);
  }

  const baseFilename = catalogBundleBaseFilename(slug, renderedParts.length === 1 ? sharedFingerprint : fingerprint);
  const documents: GeneratedCatalogPdf[] = [];
  const manifestParts: CatalogBundleManifestPart[] = [];

  for (let index = 0; index < renderedParts.length; index += 1) {
    const part = renderedParts[index];
    const filename = catalogPartFilename(baseFilename, index, renderedParts.length);
    await writeAtomically(path.join(CATALOG_DIRECTORY, filename), part.pdf);
    documents.push(catalogDocument(filename, part.items.length, part.pdf.byteLength, true));
    manifestParts.push({
      filename,
      productCount: part.items.length,
      productIds: part.items.map((product) => product.id),
      sizeBytes: part.pdf.byteLength,
    });
  }

  const manifest: CatalogBundleManifest = { version: 1, productIds, parts: manifestParts };
  await writeAtomically(path.join(CATALOG_DIRECTORY, `${baseFilename}.json`), JSON.stringify(manifest));
  return { documents, productCount: productIds.length };
}

async function generateCatalogPdfBundleForProducts(
  products: CatalogProductImage[],
  slug: string,
  title: string,
  options?: CatalogPdfBundleOptions,
): Promise<GeneratedCatalogPdfBundle> {
  const maxBytes = catalogBundleMaxBytes(options);
  const contentFingerprint = getCatalogFingerprint(products);
  const fingerprintForLimit = (limit: number) => createHash("sha256")
    .update(slug)
    .update(contentFingerprint)
    .update(`max-bytes:${limit}`)
    .digest("hex")
    .slice(0, 16);
  const fingerprint = fingerprintForLimit(maxBytes);
  const sharedFingerprint = maxBytes === MAX_CATALOG_PDF_BYTES ? fingerprint : fingerprintForLimit(MAX_CATALOG_PDF_BYTES);
  const cacheKey = `${slug}-${fingerprint}-${maxBytes}`;
  const existing = inFlightCatalogBundles.get(cacheKey);
  if (existing) return existing;

  const generation = createCatalogPdfBundle(products, slug, title, fingerprint, sharedFingerprint, maxBytes).finally(() => {
    inFlightCatalogBundles.delete(cacheKey);
  });
  inFlightCatalogBundles.set(cacheKey, generation);
  return generation;
}

export async function generateProjectorCatalogPdf() {
  const products = await findProjectorImages();
  if (!products.length) throw new Error("No hay proyectores publicados para el catálogo.");

  const bundle = await generateCatalogPdfBundleForProducts(products, "proyectores", "CATÁLOGO DE PROYECTORES");
  if (bundle.documents.length !== 1) throw new CatalogPdfSizeLimitError();
  return bundle.documents[0];
}

/** Generate every matching, saleable product as one or more ordered PDFs.
 * Each document is independently Telegram-safe and the union is manifest-
 * checked to contain every selected product exactly once. */
export async function generateCatalogPdfBundle(request: CatalogRequest, options?: CatalogPdfBundleOptions) {
  const products = await findCatalogImages(request.terms);
  if (!products.length) {
    throw new Error(`No encontramos productos publicados para el catálogo de ${request.terms.join(" ")}.`);
  }
  return generateCatalogPdfBundleForProducts(products, request.slug, request.title, options);
}

/** Legacy callers that can only deliver one attachment retain their existing
 * contract. They fail explicitly rather than quietly returning the first part
 * of a multi-document catalogue. */
export async function generateCatalogPdf(request: CatalogRequest) {
  const bundle = await generateCatalogPdfBundle(request);
  if (bundle.documents.length !== 1) throw new CatalogPdfSizeLimitError();
  return bundle.documents[0];
}

// Compatibility surface for internal catalog consumers. These helpers retain
// the structured result expected by the existing assistant flows.
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function generateRequestedCatalogPdf(
  content: string,
  _includeScreenExtenders = false,
  _catalogSnapshot?: unknown,
  // These are intentionally permissive because the legacy assistant owns the
  // richer product snapshot type in a separately deployed release.
  selection?: any,
) {
  const request = parseCatalogRequest(content);
  const catalog = request ? await generateCatalogPdf(request) : null;
  return {
    catalog,
    products: (selection?.products ?? []) as any[],
    label: selection?.label ?? request?.terms.join(" ") ?? "productos",
    scopes: selection?.scopes ?? [],
    brands: selection?.brands ?? [],
    categories: selection?.categories ?? [],
    types: selection?.types ?? [],
    terms: selection?.terms ?? request?.terms ?? [],
    scoped: selection?.scoped ?? Boolean(request),
    unmatchedScopes: selection?.unmatchedScopes ?? [],
  };
}

export async function generateRequestedProductImages(
  _content: string,
  selection?: any,
) {
  return {
    products: (selection?.products ?? []) as any[],
    outboundMessages: [] as { type: "IMAGE"; content: string; mediaUrl: string }[],
    scopes: [],
    brands: selection?.brands ?? [],
    categories: selection?.categories ?? [],
    types: selection?.types ?? [],
    terms: selection?.terms ?? [],
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
