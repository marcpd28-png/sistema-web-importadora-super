import { buildEditorialFields, type EditorialContent, EditorialWriteError } from "./editorial-payload";

export function isGenericOffer(code: string, title: string) {
  return /^N002-\d+$/i.test(code) && /ACCESORIOS VARIOS EN OFERTA/i.test(title);
}

export function readableFields(record: Record<string, unknown>) {
  return ["name_long", "factory_code"].every(k => Object.hasOwn(record, k) &&
    (record[k] === null || typeof record[k] === "string"));
}

// Never treat an omitted field as an empty one. Existing HTML is opaque.
// Keep factory_code unchanged: it may contain the manufacturer's part number.
export function planAddition(record: Record<string, unknown>, content: EditorialContent) {
  if (!readableFields(record)) throw new EditorialWriteError("UNREADABLE", "El ERP no muestra ambos campos.");
  const old = String(record.name_long ?? "");
  const { name_long: block } = buildEditorialFields(content);
  if (old.includes(block)) return null;
  // An edited table cannot be safely reconciled by matching labels alone.
  if (/<table\b|especificaciones\s+t[eé]cnicas/i.test(old) ||
      content.specifications.some(s => s.value.trim().length >= 6 && old.includes(s.value.trim()))) {
    throw new EditorialWriteError("REVIEW", "Hay datos previos superpuestos.");
  }
  const name_long = old + block;
  if (name_long.length > 20000) throw new EditorialWriteError("TOO_LONG", "La ficha combinada excede el límite.");
  return { name_long, factory_code: record.factory_code };
}
