import { createHash } from "node:crypto";
import sharp from "sharp";
import { photoView } from "./catalog-photo-views";

// Use the same price-free presentation in chats and on the web. The entire
// card depends on the exact reviewed bytes, including the fixed caption.
// Never fall back to the printed prices if a mirror is replaced in place.
export async function renderPhotoView(fileName: string, source: Buffer) {
  const view = photoView(fileName);
  if (!view) return;
  if (createHash("sha256").update(source).digest("hex") !== view.digest)
    throw Error("Se requiere revisar la nueva fotografía");
  const { width, height } = view.viewport;
  const bar = 116;
  const caption = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="' +
      bar +
      '">' +
      '<rect width="100%" height="100%" fill="#073777"/>' +
      '<g font-family="DejaVu Sans, sans-serif" text-anchor="middle">' +
      '<text x="50%" y="48" font-weight="bold" font-size="32" fill="white">' +
      view.title +
      "</text>" +
      '<text x="50%" y="88" font-size="23" fill="#dbedff">' +
      view.code +
      "  ·  " +
      view.detail +
      "</text></g></svg>",
  );
  return sharp(source, { limitInputPixels: 32000000, failOn: "error" })
    .extract(view.viewport)
    .extend({ bottom: bar, background: "#073777" })
    .composite([{ input: caption, left: 0, top: height }])
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 93 })
    .toBuffer();
}
