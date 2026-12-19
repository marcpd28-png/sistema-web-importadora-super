import { getPublicProductName } from "./product-name";
import { words } from "./astra-policy";
import { verifiedDetails } from "./astra-question";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";

export const publishedFields = {
  digitalProfile: { select: { status: true, descriptionFull: true, descriptionShort: true } },
  documents: {
    where: { type: { in: ["MANUAL", "GUIDE", "PDF"] as string[] } },
    orderBy: { sortOrder: "asc" },
    select: { url: true, type: true },
    take: 5,
  },
} as const;

export function productSources(row: {
  digitalProfile: { status: string; descriptionFull: string | null; descriptionShort: string | null } | null;
  documents: { url: string; type: string }[];
}) {
  const profile = row.digitalProfile;
  const documentation = row.documents.flatMap((d) => {
    const url = URL.parse(d.url, "https://tiendavirtualsuper.com");
    if (!url || url.username || url.password || url.search || url.hash || url.protocol !== "https:") return [];
    const local =
      url.origin === "https://tiendavirtualsuper.com" && /^\/uploads\/documents\/[\w.-]+\.pdf$/i.test(url.pathname);
    const official = url.origin === "https://www.jbl.com.br" && /\.pdf$/i.test(url.pathname);
    return local || official ? [url.href] : [];
  });
  return {
    manual: documentation[0],
    published: profile?.status === "PUBLICADA" ? profile.descriptionFull || profile.descriptionShort : null,
    specsPublished: profile?.status === "PUBLICADA",
  };
}

export function factSheet(item: Card) {
  const name = getPublicProductName(item.name)
    .replace(/\s*\(?COD[.;: ]+[\w-]+\)?$/i, "")
    .trim();
  const title = [
    /\b(\d+(?:[.,]\d+)?)\s*cm\b/i.exec(name)?.[0],
    /\bRGB\b/i.exec(name)?.[0],
    /\b\d+\s+lentes?\b/i.exec(name)?.[0],
    /\b\d+\s*(?:MP|mAh|GB|W|V|lm)\b/i.exec(name)?.[0],
    /\b(?:Wi-?Fi|Bluetooth)\b/i.exec(name)?.[0],
  ].filter(Boolean);
  const model = /\b(?:[a-z]{1,6}-)?[a-z]{0,6}\d{2,6}[a-z]?$/i.exec(name)?.[0];
  const details = verifiedDetails(item).filter(
    (v) => !words(item.name).includes(words(v)) && !words(v).includes(words(name)),
  );
  const lines: string[] = [];
  if (model) lines.push("Modelo " + model + ".");
  if (title.length) lines.push("Datos del producto · " + title.join(" · ") + ".");
  if (item.artwork) lines.push(item.artwork.note);
  if (item.manual) lines.push("Documento del producto " + item.manual);
  for (const detail of details) {
    if (lines.join("\n").length + detail.length > 430) {
      lines.push("Más detalles en https://tiendavirtualsuper.com/p/" + encodeURIComponent(item.slug));
      break;
    }
    lines.push(detail);
  }
  if (!details.length && !item.manual && !item.artwork) lines.push("La tienda no tiene más especificaciones publicadas para este modelo.");
  return lines.join("\n");
}
