import type { draftPacket } from "./sale-whatsapp-draft";

export type SalePacket = ReturnType<typeof draftPacket>;
// The installed WhatsApp Web extension pastes captions up to 1,000 characters.
export const saleCaptionLimit = 1000;
export const salesGroup = "💲*Ventas* tienda virtual 🦁";

// The recipient must be chosen in WhatsApp. A customer's number is never a destination.
export function saleText(packet: SalePacket, origin: string) {
  const files = packet.files.map(f => {
    const url = new URL(f.path, origin);
    if (url.origin !== origin || !url.pathname.startsWith("/api/admin/")) throw Error("Adjunto no válido");
    return (f.path.startsWith("/api/admin/quotes/") ? "Cotización PDF" : "Comprobante") + " · " + url.href;
  });
  return [packet.text, ...(files.length ? ["", "Archivos privados · Inicia sesión en Super", ...files] : [])].join("\n");
}

export function salesWhatsAppLink(text: string) {
  return "https://wa.me/?text=" + encodeURIComponent(text);
}

export async function saleFile(item: SalePacket["files"][number], signal: AbortSignal) {
  const response = await fetch(item.path, { signal, cache: "no-store", mode: "same-origin", redirect: "error" });
  if (!response.ok) throw Error("Archivo no disponible");
  const blob = await response.blob();
  const ext = new Map([["image/jpeg","jpg"],["image/png","png"],["image/webp","webp"],["application/pdf","pdf"]]).get(blob.type);
  if (!ext || (item.kind === "PDF") !== (ext === "pdf") || !blob.size || blob.size > 12 * 1024 * 1024)
    throw Error("Formato o tamaño no admitido");
  const name = item.name.endsWith("." + ext) ? item.name : item.name + "." + ext;
  return new File([blob], name, { type: blob.type });
}
