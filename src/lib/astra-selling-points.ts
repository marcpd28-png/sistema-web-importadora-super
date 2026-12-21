import { words } from "./astra-policy";
import { webMoney } from "./web-order";
import type { Answer, Cart } from "./astra-chat-cart";

type Card = { name: string; code: string; technicalSpecs?: string | null };
type Quote = Card & { stockUnits: number; unitPrice: unknown };

// Never paste arbitrary catalog prose into a sales message. Map positive,
// explicit specification lines to short facts, preserving units and qualifiers.
export function sellingPoint(p: Card): string {
  const name = words(p.name);
  const lines = (p.technicalSpecs ?? "")
    .split(/\r?\n/)
    .map((s) =>
      s
        .replace(/[*]/g, "")
        .replace(/^[-\s]+/, "")
        .trim(),
    )
    .filter(
      (s) =>
        s.length < 300 &&
        !/\b(?:no|sin|opcional|excepto|requiere|solo|excluye|aparte|segun)\b/.test(
          words(s),
        ),
    );
  const has = (r: RegExp) => lines.some((s) => r.test(words(s)));
  const facts: string[] = [];
  if (/\b(?:enfriador de aire|climatizador)\b/.test(name)) {
    if (has(/^(?:caracteristica \d+|funcion) temporizador$/))
      facts.push("temporizador integrado");
    if (has(/^caracteristica \d+ panel digital$/)) facts.push("panel digital");
    if (has(/^funcion enfriamiento por evaporacion$/))
      facts.push("enfriamiento por evaporación");
    const speeds = lines
      .map(words)
      .map((s) => /^velocidad ([2-9]) velocidades$/.exec(s))
      .find(Boolean);
    if (speeds) facts.push(speeds[1] + " velocidades");
    if (has(/^alimentacion usb$/)) facts.push("alimentación USB");
  } else if (/\b(?:tablet|blackview link)\b/.test(name)) {
    if (has(/^funcion control parental$/)) facts.push("control parental");
    if (has(/^incluye .*funda protectora\b/))
      facts.push("funda protectora incluida");
    const screen = lines
      .map((s) =>
        /^pantalla:\s*(?:ips\s+)?(?:de\s+)?(\d{1,2}(?:[.,]\d{1,2})?) pulgadas\b/i.exec(
          s,
        ),
      )
      .find(Boolean);
    if (screen) facts.push("pantalla de " + screen[1] + " pulgadas");
    const storage = lines
      .map((s) => /^almacenamiento:\s*(\d{1,4})\s*GB\b/i.exec(s))
      .find(Boolean);
    if (storage) facts.push(storage[1] + " GB de almacenamiento");
  } else if (/\b(?:smart ?watch|reloj inteligente)\b/.test(name)) {
    if (has(/^bluetooth .*llamadas bluetooth y altavoz$/))
      facts.push("llamadas por Bluetooth con altavoz");
    if (has(/^pantalla amoled\b/)) facts.push("pantalla AMOLED");
    if (has(/^posicionamiento gnss integrado gps\b/))
      facts.push("GPS integrado");
  } else if (/\bcamara (?:de )?(?:seguridad|vigilancia)\b/.test(name)) {
    if (has(/^incluye panel solar$/)) facts.push("panel solar incluido");
    if (has(/^(?:caracteristica \d+|funcion) deteccion de movimiento$/))
      facts.push("detección de movimiento");
  } else if (/\bventilador\b/.test(name)) {
    if (has(/^(?:montaje pedestal|incluye ventilador .* con pedestal\b)/))
      facts.push("con pedestal");
    if (has(/^velocidades 3 velocidades$/)) facts.push("3 velocidades");
  }
  const point = facts.slice(0, 2).join(" y ");
  return point ? point.charAt(0).toUpperCase() + point.slice(1) : "";
}

export function preference(raw: string) {
  if (raw.length > 120 || /[<>@$:/]/.test(raw)) return;
  const q = words(raw).replace(/ (?:por favor|porfa)$/, "");
  if (
    /^(?:(?:y|tienen|tienes|hay|no hay|no tienen|quiero|busco|uno|una|otro|otra|algo|un poco|de tamano) )*mas grande(?:s)?(?: no hay| no tienen| tienes| hay)?$/.test(
      q,
    )
  )
    return "size";
  if (
    /^(?:y )?(?:cual (?:de (?:los|las) (?:dos|tres) )?(?:me recomiendas|me conviene|es mejor|elijo)|que diferencia (?:hay|tienen)|que ventajas tiene|en que se diferencian|cual es la diferencia|comparalos|que me recomiendas|por que (?:me conviene|comprarlo|ese))$/.test(
      q,
    )
  )
    return "compare";
  if (
    /^(?:(?:el|la|uno|una|quiero|prefiero|dame|me interesa|que|tiene|tenga|con|de|del|mas) )*(?:temporizador|timer|panel digital|usb|control parental|funda|pantalla amoled|llamadas|panel solar|deteccion de movimiento|economico|barato|economica|barata)$/.test(
      q,
    )
  )
    return "feature";
}

function featureMatches(card: Quote, raw: string, lowest: number) {
  const q = words(raw).replace(/ (?:por favor|porfa)$/, "");
  if (/(?:economico|barato|economica|barata)$/.test(q))
    return Number(card.unitPrice) === lowest;
  const term = q.match(
    /(?:temporizador|timer|panel digital|usb|control parental|funda|pantalla amoled|llamadas|panel solar|deteccion de movimiento)$/,
  )?.[0];
  return (
    !!term &&
    words(sellingPoint(card)).includes(term === "timer" ? "temporizador" : term)
  );
}

export function guideSelection(
  rows: Quote[],
  raw: string,
  cart: Cart,
): Answer | undefined {
  const topic = preference(raw);
  if (
    !topic ||
    !rows.length ||
    rows.length > 3 ||
    cart.webOrder ||
    cart.box ||
    cart.detailChoice ||
    cart.compare ||
    (cart.quantity ?? 1) !== 1 ||
    rows.length !== cart.choices?.length ||
    rows.some(
      (p, i) =>
        p.code !== cart.choices?.[i] ||
        !/^[-A-Z0-9]{2,36}$/.test(p.code) ||
        p.stockUnits < 1 ||
        !(Number(p.unitPrice) > 1),
    )
  )
    return;
  const coolers = rows.every(
    (p) =>
      /\benfriador de aire\b/.test(words(p.name)) &&
      !/\b(?:celular|laptop|auto)\b/.test(words(p.name)),
  );
  if (topic === "size" && !coolers) return;
  const cheapest = Math.min(...rows.map((p) => Number(p.unitPrice)));
  const selected =
    topic === "feature"
      ? rows.filter((p) => featureMatches(p, raw, cheapest))
      : rows;
  if (!selected.length) return;
  const next = { ...cart, asking: true, choices: selected.map((p) => p.code) };
  next.sizeInquiry = topic === "size";
  delete next.proposedQty;
  const ask = (text: string): Answer => ({ kind: "ask", text, cart: next });
  const intro =
    topic === "size"
      ? "No tengo confirmado un enfriador más grande ni cuántos m² cubre cada modelo.\n"
      : "";
  const details = selected.map((p) => sellingPoint(p));
  if (details.some((s) => !s)) return;
  const price = (p: Quote) =>
    webMoney(Math.round(Number(p.unitPrice) * 100), "S/");
  if (selected.length === 1) {
    const p = selected[0];
    if (topic === "size")
      return ask(
        intro + p.code + " · " + details[0] + ". ¿Qué medidas necesitas?",
      );
    next.proposedQty = 1;
    return ask(
      p.code +
        " · " +
        details[0] +
        ". " +
        price(p) +
        " por unidad.\n¿Te preparo una unidad de " +
        p.code +
        "?",
    );
  }
  if (!intro && new Set(details).size === 1) return;
  const lines = selected.map(
    (p, i) =>
      i + 1 + ". " + p.code + " · " + price(p) + " c/u · " + details[i] + ".",
  );
  const saving = Math.round(
    (Math.max(...selected.map((p) => Number(p.unitPrice))) - cheapest) * 100,
  );
  const best = selected.filter((p) => Number(p.unitPrice) === cheapest);
  const note =
    selected.length === 2 && best.length === 1 && saving > 0 && !intro
      ? "Con " +
        best[0].code +
        " ahorras " +
        webMoney(saving, "S/") +
        " por unidad.\n"
      : "";
  return ask(
    intro +
      lines.join("\n") +
      "\n" +
      note +
      (topic === "size"
        ? "Si te sirve alguno, dime el número de opción. Si necesitas un tamaño mínimo, ¿qué medida buscas?"
        : "¿Cuál prefieres? Dime el número de opción."),
  );
}
