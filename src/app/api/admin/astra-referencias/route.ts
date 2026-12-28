import { z } from "zod";
import { offerSchema, publicationId } from "@/lib/astra-publication";
import { tiktokSources, visualSources } from "@/lib/astra-video-sources";
import { getMessagingOwnerSession } from "@/lib/auth";
import { photoDelivery } from "@/lib/astra-photo-delivery";
import { applyPhotoFilter } from "@/lib/astra-sent-photos";
import { photoIntent } from "@/lib/astra-photo-request";
import { cleanText } from "@/lib/astra-clean-text";
import { prisma } from "@/lib/prisma";
import { createSuperBotRateLimiter } from "@/lib/super-bot-security";
import { currentPolicy } from "@/lib/astra-policy-store";
import { mediaServices, prepareMediaDraft } from "@/lib/astra-media";
import { readBounded, cleanImage } from "@/lib/astra-media-files";
import { learningEnabled } from "@/lib/astra-learning";
import { analyzeProductPhoto } from "@/lib/astra-visual-inquiry";
import { compareApprovedViews } from "@/lib/astra-product-views";
import { draftServices } from "@/lib/whatsapp-draft";
import { addVisualReference, detachVisualReference, hasOwnViews, listVisualReferences, readAdReferenceImage,
  ReferenceError, visualOrigin } from "@/lib/product-ad-references";

const sku = z.string().trim().min(1).max(64);
const image = z.string().max(2_000_000).regex(/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+={0,2}$/);
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list"), filter: z.string().trim().max(64), page: z.number().int().min(0).max(999) }),
  z.object({ action: z.literal("lookup"), code: sku }),
  z.object({ action: z.literal("attach"), image, code: sku, id: z.string().min(1).max(128),
    sourceUrl: z.string().max(512).refine(s=>!!publicationId(s)).optional(), offer: offerSchema.optional(),
    origin: z.enum(visualSources), terms: z.array(z.string().trim().min(2).max(80)).max(6), verified: z.literal(true) }),
  z.object({ action: z.literal("detach"), file: z.string().max(160), reviewedAt: z.string().max(64) }),
  z.object({ action: z.literal("test"), image, question: z.string().max(600).default(""), channel: z.enum(["WHATSAPP", "MESSENGER"]) }),
  z.object({ action: z.literal("testViews"), image, channel: z.enum(["WEB","WHATSAPP","MESSENGER"]) }),
]);
const limiter = createSuperBotRateLimiter({ perClientLimit: 60, globalLimit: 120 });
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const json = (data: object, status = 200) => Response.json(data, { status, headers });
const denied = () => json({ error: "No autorizado." }, 403);
const bytes = (image: string) => Buffer.from(image.slice(image.indexOf(",") + 1), "base64");

export async function GET(request: Request) {
  if (!await getMessagingOwnerSession()) return denied();
  const file = new URL(request.url).searchParams.get("file");
  if (!file || !(await listVisualReferences()).some(r => r.file === file)) return json({}, 404);
  const img = await readAdReferenceImage(file, 230);
  return img ? new Response(new Uint8Array(bytes(img)), { headers: { ...headers, "Content-Type": "image/jpeg" } }) : json({}, 404);
}

export async function POST(request: Request) {
  const session = await getMessagingOwnerSession();
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (!session || !origin || origin.host !== request.headers.get("host")?.toLowerCase() ||
      !["https:", "http:"].includes(origin.protocol) || !request.headers.get("content-type")?.startsWith("application/json")) return denied();
  if (!limiter.check(session.userId).allowed) return json({ error: "Espera un momento antes de continuar." }, 429);
  let data: z.infer<typeof input>;
  try {
    data = input.parse(JSON.parse((await readBounded(new Response(request.body), 2_010_000)).toString("utf8")));
  } catch { return json({ error: "Revisa el código, la foto y las palabras de búsqueda." }, 400); }
  try {
    if (data.action === "list") {
      const all = await listVisualReferences();
      const filter = data.filter.toLowerCase();
      const filtered = all.filter(r => [r.code, visualOrigin(r), ...(r.searchTerms ?? [])].join(" ").toLowerCase().includes(filter)).reverse();
      const videoCounts = Object.fromEntries(tiktokSources.map(name => [name, all.filter(r => visualOrigin(r) === name).length]));
      return json({ videoCounts, total: all.length, products: new Set(all.map(r => r.code)).size, count: filtered.length,
        rows: filtered.slice(data.page * 12, data.page * 12 + 12).map(r =>
          ({ file: r.file, code: r.code, reviewedAt: r.reviewedAt, origin: visualOrigin(r) })) });
    }
    if (data.action === "detach") {
      await detachVisualReference(data.file, data.reviewedAt);
      return json({ ok: true });
    }
    if (data.action === "test" || data.action === "testViews") {
      if (!await draftServices.enabled()) return json({ error: "Sugerencias en pausa." }, 409);
      const { config } = await currentPolicy(data.channel);
      const photo = bytes(data.image);
      if(data.action==="testViews"){
        if(!learningEnabled(config,true))return json({error:"Revisa la configuración de análisis de imágenes, interpretación y correcciones del canal."},409);
        if(!await hasOwnViews())return json({error:"Vincula primero dos fotos propias distintas al mismo código de catálogo."},409);
        const key=process.env.OPENAI_API_KEY;
        if(!key)return json({error:"El análisis visual no está disponible."},409);
        const observation=await analyzeProductPhoto(await cleanImage(photo),key,{multipleViews:true});
        const preview=await compareApprovedViews(observation,{...config,multipleViews:true},"preview");
        if(!preview)return json({error:"La prueba requiere una foto de un solo producto con dos vistas propias vinculadas. Evita capturas de video y códigos visibles."},409);
        return json({status:200,...photoDelivery(preview.text,preview.evidence,config)},200);
      }
      const result = await prepareMediaDraft({ channel: data.channel, conversationId: "preview", messageId: "preview", message: "",
        recentMessages: [], caption: cleanText(data.question), source: { id: "preview", media: { kind: "image", id: "preview" } } },
        config, draftServices, { ...mediaServices, download: async () => photo });
      if (result.status !== 200) return json(result, result.status);
      const evidence = applyPhotoFilter({ ...result.evidence, photoIntent: photoIntent(cleanText(data.question)) });
      return json({ status: 200, ...photoDelivery(result.text, evidence, config) }, 200);
    }
    const rows = await prisma.product.findMany({ where: { code: { equals: data.code, mode: "insensitive" } }, take: 2,
      select: { id: true, code: true, name: true, isVisible: true, stockUnits: true, localImageUrl: true } });
    const product = rows[0];
    if (rows.length !== 1) return json({ error: "No se encontró una ficha única. Revisa el código exacto." }, 404);
    if (data.action === "lookup") return json({ product: { ...product, localImageUrl:
      product.localImageUrl?.startsWith("/uploads/products/") ? product.localImageUrl : null } });
    if (product.id !== data.id || product.code !== data.code) return json({ error: "La ficha cambió. Búscala de nuevo." }, 409);
    if (data.offer && !data.sourceUrl) return json({ error: "Indica el enlace de la promoción." }, 400);
    await addVisualReference(bytes(data.image), product, data.origin, data.terms, {sourceUrl:data.sourceUrl,offer:data.offer});
    return json({ ok: true });
  } catch (e) {
    if (e instanceof ReferenceError) return json({ error: e.message }, 409);
    return json({ error: "No se pudo completar la operación. Revisa la imagen y vuelve a intentar." }, 503);
  }
}
