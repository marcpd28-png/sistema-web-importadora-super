import { singleField } from "./astra-attribute-search";
import { words } from "./astra-policy";
import { getPublicProductName } from "./product-name";
import type { identities } from "./astra-catalog-retrieval";

export type Preference = "kidsTablet" | "humidifier" | "wallCooler";
type Row = Awaited<ReturnType<typeof identities>>[number];

export function customerPreference(q: string, lastAnswer: string, prior: string) {
  const text = q.replace(/^(?:busco|estoy buscando|quiero|tienen|me interesa|deseo|precio de|catalogo de) (?:un |una |los |las )?/, "");
  if (/^tablets? (?:para (?:los |las )?nin[ao]s?|kids|infantil(?:es)?)$/.test(text) ||
      (/^(?:una (?:que sea )?)?para nin[ao]s?(?: que modelos tienes?)?$/.test(text) &&
       /\btablet(?:s)?\b/.test(lastAnswer) && /\bagotad[oa]\b/.test(lastAnswer)))
    return { kind: "kidsTablet" as const, catalog: q.startsWith("catalogo de ") };
  // Keep the wholesale intent across a request for the brand of an unbranded fan.
  const fan = /^(?:son )?ventilador(?:es)? con humi(?:di)?ficador(?:es)?(?: (?:son |es )?genericos?(?: no tienen? marca)?)?(?: precio)?(?: por mayor)?$/;
  if (fan.test(text)) return {
    kind: "humidifier" as const,
    wholesale: /\bpor mayor$/.test(q) || (text.startsWith("son ") &&
      /\bventilador(?:es)? con humi(?:di)?ficador(?:es)?\b.*\bpor mayor\b/.test(prior)),
  };
  const air = text.replace(/^(?:(?:estoy en busca de|busco|deseo) (?:un )?)?aire acondicionado portatil (?:hola )?(?:deseo|quiero|busco) (?:un )?/, "");
  if (/^aire acondicionado (?:portatil )?(?:dos en uno|2 en 1|2en1)$/.test(air))
    return { kind: "wallCooler" as const, alternative: /\bportatil\b/.test(text) };
}

export function matchesPreference(kind: Preference, row: { name: string; technicalSpecs?: string | null }) {
  const title = words(getPublicProductName(row.name));
  if (/\b(?:repuesto|soporte|accesorio|protector|sin|no|regalo)\b/.test(title)) return false;
  if (kind === "kidsTablet") return /^(?:sq )?tablet\b.*\b(?:kids|infantil|para nin[ao]s)\b/.test(title);
  const includes = words(singleField(row.technicalSpecs, "incluye"));
  if (kind === "humidifier")
    return /^(?:sq )?ventilador\b/.test(title) && !/\b(?:no|sin|opcional)\b/.test(includes) &&
      /\b(?:con|y|incluye) humidificador\b/.test(includes);
  return kind === "wallCooler" && /^aire acondicionado (?:2en1|2 en 1)\b/.test(title) &&
    /^equipo de pared 2 en 1\b/.test(includes);
}

export function preferenceOptions(request: NonNullable<ReturnType<typeof customerPreference>>, rows: Row[], limit: number) {
  const choices = rows.filter(r => matchesPreference(request.kind, r));
  const seen = new Set<string>();
  const options = choices.filter(r => {
    const key = words(getPublicProductName(r.name)).replace(/ (?:blue|pink|azul|rosado|rosada)$/, "");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (request.wholesale) {
    const tier = choices.find(r => r.wholesaleMinQty && r.wholesaleMinQty > 1 && r.stockUnits >= r.wholesaleMinQty &&
      Number(r.wholesalePrice) > 1 && Number(r.wholesalePrice) <= Number(r.unitPrice));
    return tier ? [tier] : options.slice(0, 1);
  }
  return options.slice(0, Math.min(limit, request.kind === "wallCooler" ? 1 : 2));
}
