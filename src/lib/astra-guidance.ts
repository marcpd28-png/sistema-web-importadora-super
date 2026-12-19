import { validPackage } from "./astra-package";
import { explicitModel } from "./astra-continuity";
import { reviewedArtwork } from "./astra-catalog-evidence";
import { companionRequest } from "./astra-catalog-context";
import { namedRobot } from "./astra-catalog-constraints";
import type { Context } from "./astra-decision";
import { words, type Policy } from "./astra-policy";
import type { Requests } from "./astra-requests";
import { getCatalogRequestScope } from "./catalog-intent";
import { currentOptions, identities } from "./astra-catalog-retrieval";
import { isAdultAssistantProduct } from "./shop-assistant";
import type { ShopAssistantProductCard as Card } from "./shop-assistant-types";
import { prisma } from "./prisma";
import { listVisualReferences } from "./product-ad-references";
import { matchPublication, offerNotice } from "./astra-publication";

type Row = Awaited<ReturnType<typeof identities>>[number];
type Line = Requests["lines"][number];
type Advice = { cards: Card[]; notice: string; alternative?: boolean; ceiling?: number; exact?: boolean; offer?: Parameters<typeof offerNotice>[0] };
const robots = /\brobots? (?:con )?(?:ia|inteligencia artificial|inteligentes?)\b/;
const agricultural = /\b(?:dron|drone|drones) (?:para |de )?(?:fumiga|agricol)/;
const vehicle = /\b(?:vehiculo|coche|auto|carro|automovil)s?\b/;
const charger = /\bcargador(?:es)?\b.*\b(\d{1,2}) *en *1\b/;
const pack =
  /\b(?:caja|empaque|envoltura) (?:de color |color )?(?:verde|azul|roj[ao]|negr[ao]|blanc[ao]|amarill[ao]|morad[ao]|rosad[oa])\b/;
const screen = /\b(?:promovieron|publicacion|anunciaron|anuncio|publicidad|promocion|oferta)\b/;
const television = /\b(?:tv|televisor(?:es)?) (?:de )?(\d{2,3})(?: o (\d{2,3}))? pulgadas\b/;
const amount = /\b(?:s |hasta |con |presupuesto (?:de )?)?(\d{2,6}) soles\b/;
const sensitive =
  /\b(?:devolucion|falla|reembolso|cambio|pague|voucher|comprobante|pagos?|cancelar|pedido|reclamo|no funciona|asesora?)\b/;
const available = (r: Row) => r.isVisible && r.stockUnits > 0 && Number(r.unitPrice) > 1;
const clean = (r: Row) =>
  !isAdultAssistantProduct(r) &&
  !/\b(bienestar intimo|adultos)\b/.test(words(r.category || "")) &&
  !/https?:|www\.|[@<>\r\n]/i.test(r.name + r.code) &&
  /^[\w()-]+$/.test(r.code);
const order = (a: Row, b: Row) => Number(a.unitPrice) - Number(b.unitPrice);
const modelKey = (s: string) => words(s).replace(/ /g, "");

async function alternateRows(code: string, rows: Row[]) {
  const exact = rows.filter((r) => r.code.toUpperCase() === code.toUpperCase());
  if (exact.length) return exact;
  // Match complete values. AB-02 cannot match AB-021 or the description of an accessory.
  const key = modelKey(code);
  const spellings = [...new Set([code, key, code.replace(/[-_]/g, " "), code.replace(/([a-z])(\d)/i, "$1-$2")])];
  const sources = await prisma.product.findMany({
    where: {
      OR: [
        {
          specifications: {
            some: {
              name: { in: ["modelo", "model", "referencia", "código de modelo", "sku"], mode: "insensitive" },
              value: { in: spellings, mode: "insensitive" },
            },
          },
        },
        { variants: { some: { sku: { in: spellings, mode: "insensitive" }, isAvailable: true } } },
      ],
    },
    select: { id: true },
    take: 10,
  });
  return rows.filter(
    (r) =>
      modelKey(r.externalCode || "") === key ||
      sources.some((v) => v.id === r.id) ||
      (r.name.match(/\b[a-z]{1,6}[-_]?\d{2,6}[a-z]?(?:-[a-z0-9]+)*\b/gi) ?? []).some((t) => modelKey(t) === key),
  );
}
export const guidanceSources = { identities, refresh: currentOptions, alternateRows, refs: listVisualReferences };
export type GuidanceSources = typeof guidanceSources;

export function customerRequest(ctx: Context, p: Policy) {
  const messages = [...(p.history ? (ctx.pending ?? []) : []), ctx.message];
  const start = messages.findLastIndex((t) => /\b(?:olvida|cambiando de tema|otra cosa|ya no quiero)\b/.test(words(t)));
  return messages.slice(Math.max(0, start)).join(" ");
}

export function wantsCatalog(message: string) {
  const s = words(message);
  return (
    getCatalogRequestScope(s) !== null &&
    !/\b(?:sin|no)\b.*\bcat\w*\b|\b(?:ya (?:vi|tengo)|en el|del|segun el) catalogo\b/.test(s)
  );
}

// A customer may confirm a variant with both the printed model and the SKU.
const normalizeLabel = (s:string)=>s.replace(/\b(\d{1,3}) (\d{3}) (?=juegos\b)/g,"$1$2 ");
const labeledVariant = /^(?:es )?(?:(?:el|la|modelo|la consola|el modelo) )?([a-z]{1,6}\d{1,5}[a-z]?)(?: (?:de )?(\d{1,6} (?:juegos|gb|tb|pulgadas|watts|w|cm)))? (?:codigo|sku) ([a-z]{1,6}\d{1,6}[a-z]?)$/;

export function guidancePlan(plan: Requests | undefined, context: Context, p: Policy) {
  const raw = customerRequest(context, p);
  const s = words(raw);
  if (sensitive.test(s) || p.rules.some((r) => (" " + s + " ").includes(" " + words(r.phrase) + " "))) return plan;
  const gift = plan?.topics.includes("gift");
  const single =
    robots.test(s) ||
    agricultural.test(s) ||
    (vehicle.test(s) && /aspiradora/.test(s)) ||
    charger.test(s) ||
    (television.test(s) && amount.test(s)) ||
    pack.test(s) ||
    (screen.test(s) && /\btablet?\b/.test(s) && /\bpulgadas\b/.test(s)) ||
    !!context.publications?.length;
  const confirmation = labeledVariant.exec(normalizeLabel(s));
  const clarification = confirmation?.[3].toUpperCase() ?? explicitModel(raw);
  const onlyCode = /^(?:(?:precio|stock|del|de|modelo|codigo|tienes|hay|tienen) )*[a-z]{1,6}[-_]\d{2,6}[a-z]?\??$/i.exec(
    raw.trim(),
  );
  if (!single && !gift && !onlyCode && !clarification) return plan;
  const next = plan ?? {
    lines: [],
    topics: [],
    details: [],
    bulk: /\b(?:por|x|al) mayor\b/.test(s),
    quantityUnclear: false,
    summary: false,
    shippingTime: false,
    shippingCost: false,
    other: false,
  };
  if (clarification && next.lines.length <= 1) next.lines = [{query:clarification,code:clarification}];
  if (onlyCode && !next.lines.length) {
    const code = onlyCode[0].replace(/\?$/, "").split(" ").at(-1)!.toUpperCase();
    next.lines.push({ query: code, code });
  }
  if ((gift || single) && !next.lines.length) next.lines.push({ query: raw });
  return next;
}

export async function guide(
  line: Line,
  plan: Requests,
  context: Context,
  p: Policy,
  source: GuidanceSources,
): Promise<Advice | undefined> {
  const raw = customerRequest(context, p),
    all = words(raw);
  if (sensitive.test(all) || p.rules.some((r) => (" " + all + " ").includes(" " + words(r.phrase) + " "))) return;
  const solo = plan.lines.length === 1;
  const q = words(line.query),
    s = solo ? all : q;
  const gift = solo && plan.topics.includes("gift");
  const robot = robots.test(s),
    drone = agricultural.test(s);
  const vacuum = vehicle.test(s) && /\baspiradoras?\b/.test(s);
  const ports = charger.exec(s)?.[1],
    box = pack.test(s);
  const adSize =
    screen.test(s) && /\btablet?\b/.test(s) && /\b(?:tv|computadora|interactiva?)\b/.test(s)
      ? /\b(\d{2,3}) pulgadas\b/.exec(s)?.[1]
      : undefined;
  const sizes = television.exec(s)?.slice(1).filter(Boolean).map(Number);
  const max = Number(amount.exec(s)?.[1]);
  const ids = solo ? (context.publications ?? []) : [];
  const code =
    line.code ?? (line.fullDetails ? line.query.match(/\b[a-z]{1,6}-\d{2,6}[a-z]?\b/i)?.[0]?.toUpperCase() : undefined);
  if (!(code || ids.length || gift || robot || drone || vacuum || ports || box || adSize || (sizes && max))) return;
  const rows = await source.identities();
  const matches = (re: RegExp) => rows.filter((r) => clean(r) && re.test(words(r.name)));
  const eligible = (items: Row[]) =>
    items.filter((r) => clean(r) && available(r) && (!line.quantity || r.stockUnits >= line.quantity)).sort(order);
  const cards = async (items: Row[]) => {
    const picked = items.slice(0, Math.min(3, p.products));
    return (await source.refresh(picked)).filter(
      (c) =>
        picked.some(
          (r) => c.id === r.id && c.name === r.name && c.code === r.code && Number(r.unitPrice) === c.unitPriceValue,
        ) &&
        c.stockUnits > 0 &&
        c.unitPriceValue > 1,
    );
  };
  const only = (notice: string): Advice => ({ cards: [], notice });
  const ad = solo && (screen.test(s) || /\b(?:tik ?tok|facebook|instagram)\b/.test(s));
  if (!code && (ids.length || box || ad)) {
    const hit = matchPublication(await source.refs(), ids, raw);
    if (hit) {
      const row = rows.find((r) => r.code === hit.code && (!hit.productId || r.id === hit.productId));
      if (row && clean(row)) {
        const live = await cards(eligible([row]));
        if (!live.length)
          return only(
            "Identifiqué la referencia, pero no está disponible para cotizar" + (plan.bulk ? " por mayor" : "") + ".",
          );
        return {
          cards: live,
          exact: true,
          offer: ids.length || (ad && !box) ? hit.offer : undefined,
          notice: ids.length || (ad && !box) ? hit.offer ? "" : offerNotice(undefined) : "La descripción coincide con una referencia de empaque verificada.",
        };
      }
    }
    if (box && /\bconsolas?\b/.test(s)) {
      const color = /\b(?:caja|empaque|envoltura) (?:de color |color )?([a-z]+)/.exec(s)?.[1];
      const options = eligible(matches(/\bconsolas?\b/)).filter(row=>color && reviewedArtwork(row)?.packaging === color);
      if (options.length === 1) {
        const candidate = await cards(options);
        if (candidate.length) return {cards:candidate,alternative:true,
          notice:"Es una posible coincidencia por el empaque. "+reviewedArtwork(options[0])!.note+" ¿Es esa la consola que viste?"};
      }
    }
    if (box)
      return only(
        "El color de la caja no identifica el modelo. Para confirmar el precio, ¿me envías una foto de la etiqueta o el código" +
          (/\bconsola\b/.test(s) ? " y la memoria en GB de la consola" : "") +
          "?",
      );
    if (ids.length && !ports && !adSize)
      return only(
        "No pude vincular esa publicación con un modelo único. Para cotizar" +
          (plan.bulk ? " por mayor" : "") +
          ", envíame una captura con la etiqueta o el código del producto.",
      );
  }
  if (code) {
    const confirmation = solo && labeledVariant.exec(normalizeLabel(s));
    if (confirmation && confirmation[3].toUpperCase()===code.toUpperCase()) {
      const exact = rows.filter(r=>r.code.toUpperCase()===code.toUpperCase() && clean(r));
      const label = exact.length===1 ?  " "+normalizeLabel(words(exact[0].name))+" " : "";
      if (!label || !confirmation.slice(1,3).every(part=>!part || label.includes(" "+part+" ")))
        return only("El modelo o la presentación no coincide con la ficha de "+code+". ¿Puedes verificar la etiqueta antes de cotizar?");
      const live = await cards(eligible(exact));
      if (!live.length) return only("La referencia "+code+" no está disponible para cotizar.");
      return {cards:live,exact:true,notice:"El modelo y el código coinciden. El precio es el vigente en la tienda."};
    }
    if (rows.some((r) => r.code.toUpperCase() === code.toUpperCase() && available(r))) return;
    const records = await source.alternateRows(code, rows);
    if (!records.length && explicitModel(raw) && !line.fullDetails && /[-_]/.test(code)) {
      const seen = context.recentMessages.some(m=>m.role==="user" && (" "+words(m.text)+" ").includes(" "+words(code)+" "));
      return only("No encontré una ficha verificada para "+code+". "+(seen||/etiqueta/i.test(raw)
        ? "Conservo esa referencia. ¿Qué marca figura en el producto? Si no aparece, no puedo confirmar sus características."
        : "¿Qué marca o código de la tienda figura en el producto?"));
    }
    if (records.length !== 1)
      return records.length > 1
        ? only("Hay varias referencias para " + code + ". ¿Qué marca y versión indica la etiqueta?")
        : undefined;
    const r = records[0];
    if (!clean(r)) return;
    if (r.isVisible && r.stockUnits > 0 && Number(r.unitPrice) <= 1)
      return only("El artículo " + r.code + " figura en el catálogo. Su precio está pendiente de verificar.");
    if (line.fullDetails && words(r.name).includes(q) && available(r)) return;
    if (available(r)) {
      if (r.code.toUpperCase() === code.toUpperCase() || line.fullDetails) return;
      const live = await cards([r]);
      return live.length
        ? { cards: live, exact: true, notice: "La referencia " + code + " corresponde al código " + r.code + "." }
        : undefined;
    }
    const notice =
      "El modelo " +
      code +
      " no está disponible para cotizar" +
      (line.quantity ? " " + line.quantity + " unidades" : "") +
      ".";
    if (plan.topics.includes("discount") || line.quantity || plan.bulk || /\b(?:caja|docena)\b/.test(s)) {
      const min = r.wholesaleMinQty;
      const tier = min && min > 1 && Number(r.wholesalePrice)>0 && Number(r.wholesalePrice)<Number(r.unitPrice)
        ? " El precio mayorista de este modelo aplica desde "+min+" unidades del mismo código." : "";
      const box = validPackage(r);
      return only(notice + tier + (box ? " El siguiente tramo registrado es la caja completa de "+box.count+" unidades." : "")+
        " No puedo ofrecer un descuento ni confirmar una entrega sin existencias.");
    }
    // Require the same product family and a shared purpose for substitutes.
    const family = [
      /\baire acondicionado\b/,
      /\baspiradora\b/,
      /\btelevisor\b/,
      /\bparlante\b/,
      /\bventilador\b/,
      /\bpower bank\b/,
    ].find((re) => re.test(words(r.name)));
    if (!family || line.fullDetails || plan.details.length) return only(notice);
    const alternatives = await cards(
      eligible(
        matches(family).filter(
          (x) =>
            x.category === r.category &&
            x.id !== r.id &&
            !/\b(?:repuesto|soporte|funda|cable|adaptador)\b/.test(words(x.name)),
        ),
      ).slice(0, 2),
    );
    return {
      cards: alternatives,
      alternative: true,
      notice: notice + (alternatives.length ? " Son modelos distintos. Las funciones pueden variar." : ""),
    };
  }
  if (plan.details.length) return;
  if (sizes && max) {
    const tv = eligible(
      matches(/\b(?:tv|televisor)\b/).filter(
        (r) =>
          /televisor/.test(words(r.category || "")) &&
          !/\b(?:box|rack|control|stick|soporte|adaptador|cable)\b/.test(words(r.name)),
      ),
    );
    const size = (r: Row) => Number(/\b([1-9]\d{1,2})(?:inch|pulgadas)?\b/.exec(words(r.name))?.[1]);
    const same = tv.filter((r) => sizes.includes(size(r)));
    const exact = same.filter((r) => Number(r.unitPrice) <= max);
    const lower = tv
      .filter((r) => size(r) > 0 && size(r) < Math.min(...sizes) && Number(r.unitPrice) <= max)
      .sort((a, b) => size(b) - size(a));
    const picks = await cards(exact.length ? exact : [...lower.slice(0, 1), ...same.slice(0, 1)]);
    return {
      cards: picks,
      ceiling: max,
      alternative: !exact.length,
      notice: exact.length
        ? "Coinciden con las pulgadas y el presupuesto."
        : "No encontré un televisor de " + sizes.join(" o ") + " pulgadas por hasta S/ " + max + ".",
    };
  }
  if (adSize) {
    const screens = eligible(matches(/\bpantalla interactiv[oa]\b/));
    const full = screens.filter((r) => new RegExp("\\b" + adSize + '\\s*(?:["”]|pulgadas|inch)', "i").test(r.name));
    const archived = matches(/\bpantalla interactiv[oa]\b/).filter(r=>!available(r) && new RegExp("\\b"+adSize+'\\s*(?:["”]|pulgadas|inch)',"i").test(r.name));
    if (!full.length && archived.length) {
      const models=archived.flatMap(r=>r.name.match(/\b[A-Z]{2,5}-?\d{2,4}[A-Z]?\b/gi)?.filter(token=>token!==r.code)??[]).slice(0,3);
      return only("Las pantallas interactivas de "+adSize+" pulgadas"+(models.length?" ("+models.join(", ")+")":"")+" figuran sin disponibilidad. No pude verificar la promoción. ¿Tienes el enlace del anuncio o el modelo?");
    }
    const other = screens.filter((r) => /\d+\s*(?:"|”|pulgadas|inch)/i.test(r.name));
    const sizesSeen = new Set<string>();
    const distinct = other.filter((r) => {
      const key = /(\d+)\s*(?:"|”|pulgadas|inch)/i.exec(r.name)?.[1];
      if (!key || sizesSeen.has(key)) return false;
      sizesSeen.add(key);
      return true;
    });
    const picks = await cards(full.length ? full : distinct.slice(0, 2));
    return {
      cards: picks,
      alternative: true,
      notice:
        "No pude confirmar la promoción de " +
        adSize +
        " pulgadas" +
        (!full.length ? " ni disponibilidad en esa medida" : "") +
        ". ¿Me compartes el enlace o una captura del anuncio para comprobar el modelo?",
    };
  }
  if (drone) {
    const picks = await cards(eligible(matches(/\b(?:drones?|dron)\b.*\b(?:agricola|fumiga\w*)\b/)));
    return {
      cards: picks,
      notice: picks.length
        ? "Revisa el uso indicado en cada ficha."
        : "No encontré drones con uso para fumigación confirmado y disponibles en el catálogo.",
    };
  }
  if (vacuum) {
    const autos = eligible(
      matches(/\baspiradoras?\b/).filter((r) => vehicle.test(words([r.name, r.technicalSpecs, r.description].join(" ")))),
    );
    const picks = await cards(autos);
    return {
      cards: picks,
      notice: picks.length
        ? "Modelos para vehículo."
        : "No tengo " +
          (line.quantity ? line.quantity + " unidades" : "stock") +
          " de mini aspiradoras con uso para auto confirmado. No puedo cotizar" +
          (line.quantity === 12 ? " esa docena" : " ese modelo") +
          " por ahora.",
    };
  }
  if (ports) {
    const variants = matches(/\bcargador(?:es)?\b/).filter((r) => charger.exec(words(r.name))?.[1] === ports);
    const wanted = /\binalambric[oa]\b/.test(s) ? "inalámbrico" : vehicle.test(s) ? "para auto" : "";
    const matching = variants.filter(r => !wanted || (wanted==="inalámbrico" ? /inalambric/.test(words(r.name)) : vehicle.test(words(r.name))));
    const picks = await cards(eligible(matching));
    if (wanted) {
      const label = "cargador "+wanted+" "+ports+" en 1";
      if (!picks.length) return only("El "+label+" no está disponible para cotizar"+(plan.bulk?" por mayor":"")+". ¿Quieres revisar otro modelo de ese tipo?");
      return { cards:picks, alternative:matching.length>1, notice: matching.length===1 ? "Coincide con el tipo solicitado." : "¿Cuál modelo del "+label+" viste?" };
    }
    const types = [
      ...new Set(
        variants.flatMap((r) =>
          vehicle.test(words(r.name)) ? ["para auto"] : /inalambric/.test(words(r.name)) ? ["inalámbrico"] : [],
        ),
      ),
    ];
    return {
      cards: picks,
      alternative: true,
      notice:
        (picks.length
          ? "No pude verificar cuál es el del anuncio."
          : "No tengo un cargador " + ports + " en 1 disponible para cotizar" + (plan.bulk ? " por mayor" : "") + ".") +
        (types.length > 1
          ? " ¿El del anuncio es " + types.join(" o ") + "?"
          : " ¿Me compartes el enlace o una captura del anuncio?"),
    };
  }
  if (robot || gift) {
    // Resolve the requested models before filtering by quantity or looking
    // for reviewed AI features. A shortage is never consent to switch models.
    if (robot) {
      if (/\b(fundas?|estuches?|cables?|accesorios?|cargador(?:es)?|repuestos?|baterias?)\b/.test(s))
        return only("¿Me compartes el código o una foto del accesorio que buscas para verificar la compatibilidad?");
      const names = companionRequest(s)?.names ?? [];
      const clarify = () => only("¿Me compartes el código o una foto de la etiqueta para confirmar el modelo del robot?");
      if (names.length) {
        if (names.length > p.products || !p.interpretNames) return clarify();
        const requested: Row[] = [];
        const notices: string[] = [];
        for (const name of names) {
          const row = namedRobot(words(name), rows);
          if (!row || !clean(row)) return clarify();
          if (!available(row)) notices.push("No tengo disponibilidad confirmada de " + name + ".");
          else if (max && Number(row.unitPrice) > max) notices.push(name + " supera el presupuesto indicado.");
          else requested.push(row);
        }
        const picks = requested.length ? await cards(requested) : [];
        if (picks.length !== requested.length) return clarify();
        if (!picks.length) notices.push("¿Te gustaría ver otras opciones?");
        return { cards: picks, exact: true, ceiling: max || undefined, notice: notices.join(" ") };
      }
      const tail = s.split(robots)[1]?.trim();
      if (tail && !/^(?:para|de|con|por|hasta|que|me|y|cuanto|precios?|catalogo|al|en|tienen|disponibles?|porfavor|gracias|unidades|\d+ (?:unidades|soles))\b/.test(tail))
        return clarify();
    }
    const candidates = robot
      ? matches(/\brobot inteligente\b/).filter((r) => /robots? de compania/.test(words(r.category || "")))
      : matches(/\b(?:ninos?|ninas?|infantil(?:es)?)\b/).filter((r) =>
          /\b(?:camara|smart ?watch|reloj|tablet|auricular|juego educativo|robot|audifono)\b/.test(words(r.name)),
        );
    const within = eligible(candidates).filter(r=>!max || Number(r.unitPrice)<=max);
    const verified = robot ? within.filter(r=>reviewedArtwork(r)?.ai) : [];
    const picks = await cards(verified.length ? verified : within);
    if (!picks.length) return;
    return {
      cards: picks,
      ceiling: max || undefined,
      notice: robot
        ? verified.length ? "Estas funciones de IA figuran en las fichas comerciales de cada modelo." : "Son robots de compañía. La ficha no confirma todas las funciones de IA. ¿Qué función te interesa?"
        : "Son opciones infantiles. Para afinar la recomendación, ¿qué edad tiene" +
          (max ? "" : " y qué presupuesto tienes") +
          "?",
    };
  }
}
