export type CatalogTechnicalAttribute = {
  key: string;
  label: string;
  value: string;
};

function normalizedText(value: string) {
  return value.normalize("NFC").replace(/\s+/g, " ").trim();
}

function add(
  attributes: CatalogTechnicalAttribute[],
  key: string,
  label: string,
  value: string,
) {
  const normalized = normalizedText(value);
  if (!normalized || attributes.some((attribute) => attribute.key === key && attribute.value === normalized)) {
    return;
  }
  attributes.push({ key, label, value: normalized });
}

function decimal(value: string) {
  return value.replace(",", ".");
}

/**
 * Extracts only values literally present in a catalog text. It is deliberately
 * conservative: this is a research aid, not a source of inferred specifications.
 */
export function extractCatalogTechnicalAttributes(value: string): CatalogTechnicalAttribute[] {
  const text = normalizedText(value);
  const normalized = text.toUpperCase();
  const attributes: CatalogTechnicalAttribute[] = [];

  for (const match of normalized.matchAll(/\bBLUETOOTH\s*(?:V(?:ERSION)?\s*)?(\d\.\d+)\b(?!\s*(?:PULG|["″]|W\b|A\b))/g)) {
    add(attributes, "bluetooth", "Bluetooth", match[1]);
  }
  if (/\bBLUETOOTH\b/.test(normalized) && !attributes.some((attribute) => attribute.key === "bluetooth")) {
    add(attributes, "bluetooth", "Bluetooth", "Sí (versión no indicada)");
  }
  for (const match of normalized.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(?:W|WATTS?)\b/g)) {
    add(attributes, "potencia", "Potencia", `${decimal(match[1])} W`);
  }
  for (const match of normalized.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(?:MAH)\b/g)) {
    const capacity = /^\d{1,3}[,.]\d{3}$/.test(match[1]) && !/^0[.,]/.test(match[1])
      ? match[1].replace(/[.,]/g, "") : decimal(match[1]);
    add(attributes, "bateria", "Batería", `${capacity} mAh`);
  }
  for (const match of normalized.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(?:WH)\b/g)) {
    add(attributes, "energia", "Energía", `${decimal(match[1])} Wh`);
  }
  for (const match of normalized.matchAll(/\b(\d{1,3}(?:[.,]\d+)?)\s*(?:V|VOLTIOS?)\b/g)) {
    add(attributes, "voltaje", "Voltaje", `${decimal(match[1])} V`);
  }
  for (const match of normalized.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(A|AMPERIOS?)(?![\p{L}\p{N}_])/gu)) {
    if (match[2] === "A" && /\sA$/.test(match[0])) {
      const following = normalized.slice(match.index + match[0].length).trimStart();
      const preceding = normalized.slice(0, match.index);
      // In Spanish the same symbol introduces wholesale thresholds, ranges and adapter endpoints.
      if (/^M[ÁA]S|^(?:USB|RJ[ -]?45|HDMI|HEMBRA|MACHO)\b/.test(following)
        || /^\d/.test(following) && !/^\d+(?:[.,]\d+)?\s*(?:W\b|V\b|PUERTOS?\b)/.test(following)
        || /(?:A\s*PARTIR\s+DE|USB[ -]?[ABC]?)\s*$/.test(preceding)
        || Number(decimal(match[1])) >= 1000 && /CARGADOR PORT[ÁA]TIL/.test(preceding)) continue;
    }
    add(attributes, "corriente", "Corriente", `${decimal(match[1])} A`);
  }
  for (const match of normalized.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(GB|TB)\s*(?:RAM)?\b/g)) {
    const raw = `${decimal(match[1])} ${match[2]}`;
    const after = normalized.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 8);
    if (/\bRAM\b/.test(match[0]) || /^\s*RAM\b/.test(after)) {
      add(attributes, "ram", "RAM", raw);
    } else {
      add(attributes, "capacidad", "Capacidad", raw);
    }
  }
  for (const match of normalized.matchAll(/\b(\d+(?:[.,]\d+)?)\s*MP\b/g)) {
    add(attributes, "camara", "Cámara", `${decimal(match[1])} MP`);
  }
  for (const match of normalized.matchAll(/(?<![\w-])(IP(?:X\d|[0-6]\d))\b/g)) {
    add(attributes, "proteccion-ip", "Protección IP", match[1]);
  }
  for (const match of normalized.matchAll(/\b(\d{3,4})\s*[X×]\s*(\d{3,4})\b/g)) {
    if (Number(match[1]) >= 640 && Number(match[2]) >= 480) {
      add(attributes, "resolucion", "Resolución", `${match[1]} × ${match[2]}`);
    }
  }
  for (const match of normalized.matchAll(/\b(4K|2K|8K|1080P|720P)\b/g)) {
    add(attributes, "resolucion", "Resolución", match[1]);
  }
  for (const match of normalized.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(?:PULGADAS?\b|PULG\b|["″](?=\s|$|[.,;)]))/g)) {
    add(attributes, "tamano-pulgadas", "Tamaño indicado", `${decimal(match[1])} pulgadas`);
  }
  if (/\bWI[ -]?FI\b/.test(normalized)) add(attributes, "wifi", "Wi-Fi", "Sí");
  if (/\b(?:USB[ -]?C|TYPE[ -]?C)\b/.test(normalized)) add(attributes, "usb-c", "USB-C", "Sí");
  if (/\bHDMI\b/.test(normalized)) add(attributes, "hdmi", "HDMI", "Sí");

  return attributes;
}
