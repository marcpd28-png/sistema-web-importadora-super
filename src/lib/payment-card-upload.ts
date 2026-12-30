import { createHash } from "node:crypto";
import sharp from "sharp";
import { maxBatchBytes, maxCardBatch, maxCardBytes, officialCardName } from "./payment-card";

export async function preparePaymentCards(form: FormData, createdBy: string) {
  const files = form.getAll("file");
  const names = form.getAll("name");
  if (!files.length || files.length > maxCardBatch || files.length !== names.length)
    throw Error("Elige hasta seis imágenes y escribe un nombre para cada una.");
  const rows = [];
  let total = 0;
  const used = new Set([officialCardName.toLowerCase()]);
  for (const [index, file] of files.entries()) {
    const raw = names[index];
    const name = typeof raw === "string" ? raw.normalize("NFC").trim().replace(/\s+/g, " ") : "";
    if (!name || name.length > 60 || /[\p{C}]/u.test(name) || used.has(name.toLowerCase()))
      throw Error("Cada tarjeta necesita un nombre distinto de hasta 60 caracteres.");
    used.add(name.toLowerCase());
    if (!(file instanceof File) || !file.size || file.size > maxCardBytes || (total += file.size) > maxBatchBytes)
      throw Error("Máximo 5 MB por imagen y 10 MB en total.");
    const filename = file.name.split(/[\\/]/).pop()?.replace(/\p{C}/gu, "").trim();
    if (!filename || filename.length > 180) throw Error("Revisa el nombre del archivo.");
    let jpeg: Buffer;
    try {
      const image = sharp(await file.arrayBuffer(), { limitInputPixels: 24_000_000, failOn: "warning" });
      const info = await image.metadata();
      if (!["jpeg", "png", "webp"].includes(info.format) || (info.pages ?? 1) > 1) throw Error();
      jpeg = await image.rotate().flatten({ background: "#fff" })
        .resize(1920, 1920, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 94, chromaSubsampling: "4:4:4" }).toBuffer();
    } catch {
      throw Error("Revisa " + filename + ". Usa una imagen JPG, PNG o WebP válida.");
    }
    if (jpeg.length > maxCardBytes) throw Error("Reduce el tamaño de " + filename + ".");
    const version = createHash("sha256").update(jpeg).digest("hex");
    rows.push({ version, name, filename, jpeg: new Uint8Array(jpeg), createdBy });
  }
  return rows;
}
