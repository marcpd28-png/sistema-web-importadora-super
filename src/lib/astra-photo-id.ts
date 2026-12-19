import { catalogPhotoCode } from "./telegram-product-image";

// The transport rewrites the URL and sometimes the extension. Keep a stable
// marker for this specific catalogue file without embedding any customer data.
export function photoIdentity(url: string) {
  if (!catalogPhotoCode(url)) return;
  return url.startsWith("/api/catalogo/fotos/") ? "file:" + url.split("/").at(-1) : "primary:" + catalogPhotoCode(url);
}

export async function photoUploadName(code: string, url: string) {
  const key = photoIdentity(url);
  if (!key || catalogPhotoCode(url) !== code) throw new Error("Foto no disponible.");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const tag = Array.from(new Uint8Array(digest).slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
  return code.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64) + "-apx-" + tag + ".jpg";
}
