import { createHash } from "node:crypto";
import { z } from "zod";
import { words } from "./astra-policy";

// Compare public post IDs locally. Do not follow customer links or pass them to a model.
export function publicationId(value: string) {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return;
  const host = url.hostname.replace(/^(www|m|mobile)\./, "");
  let key: string | undefined;
  if (host === "instagram.com") key = /^\/(?:reels?|p|tv)\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
  if (host === "tiktok.com") key = /^\/@[\w.-]+\/video\/(\d+)\/?$/.exec(url.pathname)?.[1];
  if (host === "vm.tiktok.com" || host === "vt.tiktok.com") key = /^\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
  if (host === "facebook.com")
    key =
      /^\/(?:[\w.-]+\/)?(?:reel|posts|videos|share\/[prv])\/([\w-]+)\/?$/.exec(url.pathname)?.[1] ??
      (/^\/watch\/?$/.test(url.pathname) ? (url.searchParams.get("v") ?? undefined) : undefined);
  if (host === "fb.watch") key = /^\/([\w-]+)\/?$/.exec(url.pathname)?.[1];
  if (!key || !/^[\w-]{4,120}$/.test(key)) return;
  return createHash("sha256")
    .update(host + "/" + key)
    .digest("hex");
}

export function publicationIds(text: string) {
  return [
    ...new Set(
      (text.slice(0, 1200).match(/https:\/\/[^\s<>]+/gi) ?? []).flatMap((s) => {
        const id = publicationId(s.replace(/[.,!?)]+$/, ""));
        return id ? [id] : [];
      }),
    ),
  ];
}

export const offerSchema = z
  .object({
    price: z.number().finite().positive().max(999999).multipleOf(0.01).optional(),
    start: z.string().date(),
    end: z.string().date(),
    minUnits: z.number().int().min(1).max(9999),
  })
  .strict()
  .refine((o) => o.start <= o.end);
type Reviewed = {
  code: string;
  productId?: string;
  sourceUrl?: string;
  searchTerms?: string[];
  offer?: z.infer<typeof offerSchema>;
};
export function matchPublication(refs: Reviewed[], ids: string[], message: string) {
  if (ids.length > 1) return;
  const packaging = /\b(?:caja|empaque|envoltura) (?:de color |color )?([a-z]+)\b/.exec(words(message));
  const normalized = " "+words(message)+" ";
  const platform = /\btik ?tok\b/.test(normalized) ? "tiktok.com" : /\bfacebook\b/.test(normalized) ? "facebook.com" : /\binstagram\b/.test(normalized) ? "instagram.com" : undefined;
  const fromAd = !!platform || /\b(?:publicacion|promo|promocion|anuncio|publicidad|promovieron)\b/.test(normalized);
  const matches = refs.filter((r) => {
    if (ids.length === 1) return !!r.sourceUrl && publicationId(r.sourceUrl) === ids[0];
    if (!packaging) {
      if (!fromAd || !r.sourceUrl || !publicationId(r.sourceUrl)) return false;
      const host = new URL(r.sourceUrl).hostname;
      if (platform && host!==platform && !host.endsWith("."+platform)) return false;
      return r.searchTerms?.some(term=>{
        const key=words(term);
        return key.split(" ").length>=3 && /\d/.test(key) && normalized.includes(" "+key+" ");
      });
    }
    // Require the exact reviewed description, including the product family.
    const query = words(message).replace(/^(?:(?:precio|cuanto cuesta|de|del|la|el|una?) )+/, "");
    return r.searchTerms?.some((term) => words(term) === query && query.split(" ").length >= 3);
  });
  if (!matches.length || new Set(matches.map((r) => r.code)).size !== 1) return;
  const { code, productId } = matches[0];
  if (matches.some((r) => r.productId !== productId)) return;
  const offer =
    (ids.length === 1 || (fromAd && !packaging)) && matches.every((r) => JSON.stringify(r.offer) === JSON.stringify(matches[0].offer))
      ? matches[0].offer
      : undefined;
  return { code, productId, offer };
}

export function offerNotice(offer: Reviewed["offer"], now = Date.now(), current?:{unitPriceValue:number;wholesaleMinQty:number;wholesalePriceValue:number|null;stockUnits:number}) {
  if (!offer) return "El precio corresponde al catálogo actual. La promoción del anuncio no está confirmada.";
  const today = new Date(now - 5 * 3600_000).toISOString().slice(0, 10);
  if (today < offer.start || today > offer.end) return "La promoción no está vigente. Se muestra el precio actual.";
  if (offer.price !== undefined) {
    const unit = current && offer.minUnits >= current.wholesaleMinQty && current.wholesalePriceValue ? current.wholesalePriceValue : current?.unitPriceValue;
    if (!unit || !current || current.stockUnits < offer.minUnits || Math.round(offer.price*100)!==Math.round(unit*100))
      return "No puedo confirmar el precio del anuncio. Se muestra únicamente la tarifa actual del catálogo.";
    return "El anuncio coincide con el catálogo a S/ "+offer.price.toFixed(2)+" por unidad desde "+offer.minUnits+" unidades. Vigente hasta el "+offer.end.split("-").reverse().join("/")+".";
  }
  return (
    "La publicación indica un mínimo de " +
    offer.minUnits +
    " unidades y vigencia hasta el " +
    offer.end.split("-").reverse().join("/") +
    ". Se muestra la tarifa actual del catálogo."
  );
}
