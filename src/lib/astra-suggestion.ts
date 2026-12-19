import type { Evidence } from "./astra-policy";
import type { DraftTarget } from "./astra-review";
import { photoUploadName } from "./astra-photo-id";
import { catalogPhotoCode } from "./telegram-product-image";

export type Item = Evidence["products"][number] & { summary?: boolean };
export type ModelList = { target: DraftTarget; revision?: number; text: string; products: Item[]; evidence: Evidence };
export type Photo = File | string;
export type SendPart = (text: string, photo: Photo | undefined, signal: AbortSignal) => Promise<void>;

function summary(text: string, name = "Resumen"): Item {
  return { summary: true, name, code: name, caption: text, price: "", photo: null };
}

// Only customer-facing items belong here. Internal search references and
// the explanation of the draft are never part of an outbound message.
export function suggestionItems(e: Evidence, text: string): Item[] {
  if (e.catalogLink) return [summary(text, "Catálogo")];
  if (e.photoIntent === "avoid" || !(e.recognized || e.comparison || e.bundle || e.resolution?.type === "products" ||
      e.resolution?.type === "alternatives" || e.quotedPhotos))
    return [summary(text)];
  const items: Item[] = [];
  if (e.comparison && e.gallerySummary) items.push(summary(text));
  for (const p of e.products) {
    const photo = p.photo;
    if (e.comparison) {
      if (!photo && p.omitted) continue;
      items.push({ ...p, photo, caption: p.caption ?? p.code });
    } else if (photo) {
      // A combined quote (totals, shipping, etc.) belongs to the first
      // image only. Keep later captions tied to their own model.
      items.push({ ...p, caption: items.length ? p.code : text });
    }
    if (photo) p.extraPhotos?.forEach((url, i) => items.push({
      ...p, photo: url, caption: p.code + " · Vista " + (p.photoViews?.[i + 1] ?? i + 2),
    }));
  }
  return items.length ? items : [summary(text)];
}

export function sameModels(a: Item[], b?: Item[]) {
  return a.length === b?.length && a.every((p, i) => p.id === b[i].id && p.code === b[i].code &&
    p.price === b[i].price && p.stock === b[i].stock && p.photo === b[i].photo && p.caption === b[i].caption);
}

export async function catalogAttachment(item: Item, channel: DraftTarget["channel"], signal: AbortSignal) {
  const photo = item.photo;
  if (!photo || catalogPhotoCode(photo) !== item.code) throw new Error("Foto no disponible.");
  const image = await fetch(photo, { signal, redirect: "error", cache: "no-store" });
  if (!image.ok || !image.headers.get("content-type")?.startsWith("image/jpeg")) throw new Error("Foto no disponible.");
  const blob = await image.blob();
  if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error("Foto no disponible.");
  return channel === "WEB" ? photo : new File([blob], await photoUploadName(item.code, photo), { type: "image/jpeg" });
}

export async function deliverSuggestion(
  list: ModelList, controller: AbortController, send: SendPart,
  progress: (sent: number) => void, captions = list.products.map(p => p.caption ?? ""),
  selected = list.products.map((_, i) => i),
) {
  const { target, products, revision, text, evidence } = list;
  const { signal } = controller;
  const timeout = setTimeout(() => controller.abort(), 25_000 + selected.length * 1500);
  let attempted = 0;
  try {
    if (!selected.length || selected.some(i => !captions[i]?.trim() || captions[i].length > 1000))
      return { error: "Revisa la extensión de los mensajes antes de enviar.", stopped: false };
    const photos = new Map<number, Photo>();
    for (let start = 0; start < selected.length; start += 4) {
      await Promise.all(selected.slice(start, start + 4).map(async i => {
        if (products[i].photo) photos.set(i, await catalogAttachment(products[i], target.channel, signal));
      }));
    }
    const response = await fetch("/api/admin/astra-draft", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal, cache: "no-store",
      body: JSON.stringify(target),
    });
    const latest = await response.json();
    if (!response.ok || !latest.evidence || latest.revision !== revision || latest.text !== text ||
        latest.evidence.batchDigest !== evidence.batchDigest || !sameModels(evidence.products, latest.evidence.products) ||
        !sameModels(products, suggestionItems(latest.evidence, latest.text))) {
      return { error: "Cambió la sugerencia o la conversación. Revisa los datos actuales antes de enviar.", stopped: true };
    }
    clearTimeout(timeout);
    for (const i of selected) {
      signal.throwIfAborted();
      attempted++;
      await send(captions[i].trim(), photos.get(i), signal);
      photos.delete(i);
      progress(attempted);
    }
  } catch {
    // Never replay a series after an ambiguous provider acknowledgement.
    return attempted
      ? { error: "Envío detenido en el mensaje " + attempted + ". Comprueba el historial antes de continuar.", stopped: true, attempted }
      : { error: "No se pudieron verificar las fotos o los datos. No se envió ningún mensaje.", stopped: false };
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
