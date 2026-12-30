import { usageFetch, usageJson, oncePerTurn } from "./astra-usage";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CatalogIdentity as Product } from "./catalog-query";
import { cleanText } from "./astra-clean-text";
import { words } from "./astra-policy";
import { protectedInquiry } from "./astra-sales-context";
import { isAdultAssistantProduct, isAdultIntent } from "./shop-assistant";
import { reviewedArtwork } from "./astra-catalog-evidence";

const model = "text-embedding-3-small";
const dimensions = 512;
const file = path.resolve(".astra-index", model + "-" + dimensions + ".json");
type Index = Map<string, [string, string]>;
export const semanticEnabled = () => process.env.SUPER_BOT_LIVE_AI_ENABLED === "true" &&
  !!process.env.OPENAI_API_KEY?.trim() && process.env.ASTRA_EMBEDDINGS_ENABLED !== "false";

// Only a standalone product need. Never embed chat history, contact details or checkout steps.
export function productNeed(raw: string) {
  if (raw.length > 180 || /[^\p{L} ¿?¡!,.'-]/u.test(raw) || protectedInquiry(raw) || isAdultIntent(raw)) return false;
  const q = words(raw);
  return q.split(" ").length >= 3 &&
    !/\b(?:me llamo|mi nombre|soy|direccion|correo|telefono|celular es|vivo en|whatsapp|envios?|entrega|despacho|recojo|yape|cotizacion|unidades?|docenas?|cajas?|catalogo|descuento|horario|tienda|asesoria|arreglar|reparar|devolver|ese|esa|este|esta misma|anterior|primero|segundo modelo|precio de ese|www)\b/.test(q) &&
    /\b(?:algo para|necesito|busco|estoy buscando|quiero|quisiera|que me recomiendas?|que sirve para|tienen algo|hay algo|como puedo|no llega|no me llega|para poder|me gustaria|tienen? (?:un|una|algo)|que (?:puedo|podria) usar|me recomiendan|que me sirva para)\b/.test(q);
}

export function indexable(r: Product) {
  return r.isVisible && r.stockUnits > 0 && Number(r.unitPrice) > 0 && !isAdultAssistantProduct(r) &&
    !words(r.category ?? "").includes("bienestar intimo") && !reviewedArtwork(r)?.conflict;
}
function profile(r: Product) {
  const text = cleanText([r.name, r.category, r.brand, r.description?.slice(0,240), r.technicalSpecs].filter(Boolean).join(". "));
  return { text, digest: createHash("sha256").update(text).digest("hex") };
}

async function embed(input: string[], http: typeof fetch, operation: "index" | "embedding") {
  const timeout = operation === "index" ? 25000 : 3500;
  const response = await usageFetch(http, operation, model)("https://api.openai.com/v1/embeddings", {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeout),
    headers: { Authorization: "Bearer " + process.env.OPENAI_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ model, dimensions, input, encoding_format: "float" }),
  });
  if (!response.ok) throw new Error("embeddings HTTP " + response.status);
  const { data } = await usageJson(response, operation, model);
  if (!Array.isArray(data) || data.length !== input.length) throw new Error("Incomplete embeddings");
  return data.sort((a,b) => a.index - b.index).map(({index, embedding}, i) => {
    if (index !== i || !Array.isArray(embedding) || embedding.length !== dimensions ||
        !embedding.every(Number.isFinite)) throw new Error("Invalid embedding");
    const norm = Math.hypot(...embedding);
    if (!norm || !Number.isFinite(norm)) throw new Error("Invalid norm");
    return Float32Array.from(embedding, x => x / norm);
  });
}

async function readIndex(location: string): Promise<Index> {
  try { return new Map(JSON.parse(await readFile(location, "utf8"))); }
  catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return new Map();
    throw err;
  }
}
export async function semanticReady(raw: string) {
  if (!semanticEnabled() || !productNeed(raw)) return false;
  try { return (await stat(file)).size > 2; } catch { return false; }
}

export async function semanticIndexSize() {
  return (await readIndex(file)).size;
}

// Single writer in the draft worker. Atomic checkpoints survive restarts and partial provider outages.
export async function syncVectors(rows: Product[], location = file, http = fetch) {
  const old = await readIndex(location);
  const next: Index = new Map();
  const pending = [];
  for (const row of rows.filter(indexable)) {
    const { digest, text } = profile(row);
    const hit = old.get(row.id);
    if (hit && hit[0] === digest) next.set(row.id, hit);
    else pending.push({id: row.id, digest, text});
  }
  if (!pending.length && next.size === old.size) return next.size;
  await mkdir(path.dirname(location), { recursive: true, mode: 0o700 });
  const save = async () => {
    const tmp = location + "." + process.pid;
    await writeFile(tmp, JSON.stringify([...next]), {mode: 0o600});
    await rename(tmp, location);
  };
  if (old.size !== next.size) await save();
  for (let i = 0; i < pending.length; i += 64) {
    const batch = pending.slice(i,i+64);
    const vectors = await embed(batch.map(r => r.text), http, "index");
    batch.forEach(({id,digest}, j) => next.set(id,[digest, Buffer.from(vectors[j].buffer).toString("base64")]));
    await save();
  }
  return next.size;
}

export async function nearestProducts<T extends Product>(raw: string, rows: T[], location = file, http = fetch): Promise<T[]> {
  if (!productNeed(raw)) return [];
  try {
    const index = await readIndex(location);
    if (!index.size) return [];
    const normalized=words(raw);
    const [query] = await oncePerTurn("embedding:"+model+":"+normalized,
      ()=>embed([normalized], http, "embedding"));
    const ranked = [];
    for (const item of rows) {
      const hit = index.get(item.id);
      if (!hit || !indexable(item) || hit[0] !== profile(item).digest) continue;
      const bytes = Buffer.from(hit[1], "base64");
      if (bytes.length !== dimensions * 4) continue;
      const vector = new Float32Array(bytes.buffer, bytes.byteOffset, dimensions);
      let score = 0;
      for (let j = 0; j < dimensions; j++) score += query[j] * vector[j];
      if (score >= 0.25 && score <= 1.001) ranked.push({ item, score });
    }
    return ranked.sort((a,b) => b.score - a.score).slice(0,12).map(x => x.item);
  } catch { return []; }
}
