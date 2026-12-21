import { readFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import { catalogAuditDirectory } from "./catalog-image-audit-store";

// Private OCR evidence lives outside the public upload directory. Only approved
// fields in ProductSpecification and technicalSpecs may feed the store or bot.
const transcript = z.object({
  version: z.literal(1),
  id: z.string(),
  code: z.string(),
  photos: z.array(
    z.object({
      url: z
        .string()
        .regex(/^\/uploads\/products\/[\w.-]+\.(webp|png|jpe?g)$/i)
        .nullable(),
      hash: z.string().regex(/^[0-9a-f]{64}$/),
      heading: z.boolean(),
      text: z.string(),
      alternatives: z.array(z.string()),
      note: z.string(),
    }),
  ),
});
export type PhotoTranscript = z.infer<typeof transcript>["photos"][number] & { current: boolean };

export async function getPhotoTranscripts(
  product: {
    id: string;
    code: string;
    localImageUrl: string | null;
    media: { url: string }[];
    variants: { imageUrl: string | null }[];
  },
  root = catalogAuditDirectory(),
  uploads = path.join(process.cwd(), "public"),
): Promise<PhotoTranscript[]> {
  const file = createHash("sha256").update(product.id).digest("hex") + ".json";
  try {
    const source = transcript.parse(JSON.parse(await readFile(path.join(root, "features", file), "utf8")));
    if (source.id !== product.id || source.code !== product.code) return [];
    const urls = new Set([
      product.localImageUrl,
      ...product.media.map((m) => m.url),
      ...product.variants.map((v) => v.imageUrl),
    ]);
    return await Promise.all(
      source.photos.map(async (photo) => {
        let current = false;
        if (photo.url && urls.has(photo.url)) {
          try {
            current =
              createHash("sha256")
                .update(await readFile(path.join(uploads, photo.url)))
                .digest("hex") === photo.hash;
          } catch {
            /* Keep the archived transcription available to staff. */
          }
        }
        return { ...photo, current };
      }),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.warn("No se pudo leer la transcripción de la ficha", product.id);
    return [];
  }
}
