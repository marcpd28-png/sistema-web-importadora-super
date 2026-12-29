import type { identities } from "./astra-catalog-retrieval";
import { words } from "./astra-policy";
import type { Observation } from "./astra-visual-inquiry";
import { getPublicProductName } from "./product-name";

type Row = Awaited<ReturnType<typeof identities>>[number];
const title = (row: { name: string }) => words(getPublicProductName(row.name));

// Reviewed catalog models to OFFER, never an alias for the pictured SKU.
// Check the current title both when selecting and when refreshing a quote.
const choices = {
  kids_camera: {
    item: /^camara para ninos multimedia$/,
    lead: "No puedo confirmar ese diseño. Te puedo ofrecer esta cámara infantil.",
  },
  convertible_fan: {
    item: /^ventilador 18 ab 72412$/,
    lead: "Veo un ventilador en tres posiciones. Tengo esta opción 3 en 1, de otro diseño.",
  },
  mist_tower: {
    item: /^ventilador torre mg 0816 v$/,
    lead: "Por los dos ventiladores y la neblina, parece este modelo de torre.",
  },
  otherCooler: {
    item: /^ventilador enfriador de aire ab 12$/,
    lead: "Veo dos ventiladores y neblina. Como alternativa tengo este enfriador de otro diseño.",
  },
  karaoke_mic: {
    item: /^(?:sq )?parlante k12 con 1 microfono karaoke$/,
    lead: "El de la foto tiene el parlante integrado. Te ofrezco un kit con parlante y micrófono por separado.",
  },
  echo: {
    item: /^(?:parlante )?alexa echo show (?:5|11p?)\b/,
    lead: "Veo un Echo Show 8. Puedo ofrecerte otro tamaño.",
  },
  emo: {
    item: /^(?:sq )?mini robot inteligente emo ?[12]$/,
    lead: "Parece un EMO. La toma no distingue la versión. Tengo esta opción.",
  },
  aibi: {
    item: /^(?:sq )?mini robot inteligente aibi ?1$/,
    lead: "Parece el Aibi de base redonda del video. Tengo esta opción.",
  },
  otherRobot: {
    item: /^(?:sq )?mini robot inteligente emo ?[12]$/,
    lead: "Parece el Aibi de base redonda. Si te sirve otro robot, tengo este EMO.",
  },
};
export type PhotoOption = keyof typeof choices;

export function isConvertibleFan(row: { name: string }) {
  const name = title(row);
  return choices.convertible_fan.item.test(name) ||
    /^(?:sq )?ventilador\b.*\b3 en 1\b/.test(name) && !/\b(?:sin|repuesto|accesorio)\b/.test(name);
}
export function photoOptionLead(key: PhotoOption, card: { name: string }) {
  const choice = choices[key];
  if (choice?.item?.test(title(card))) return choice.lead;
}

export function photoOption(obs: Observation, available: Row[], previous: string, correction: boolean) {
  if (obs.scene || obs.sku.trim() || obs.capacities?.length ||
      !["other", "desktop_robot"].includes(obs.category)) return;
  const noun = words(obs.noun), model = words(obs.model);
  const reference = obs.reel ?? obs.comparison;
  // A verified reference must agree with a suggested tower. Never switch
  // product IDs because another row is cheaper or has more units.
  if (reference && (obs.appearance !== "mist_tower" || !photoOptionLead("mist_tower", reference))) return;
  const pick = (key: PhotoOption) => {
    const row = available.find(r => (!reference || (reference.id === r.id && reference.code === r.code &&
      reference.name === r.name)) && photoOptionLead(key, r) && (!correction ||
      !(" " + previous + " ").includes(" " + words(r.code) + " ")));
    if (row) return { key, code: row.code };
  };
  if (!model && /^robot\b/.test(noun)) {
    if (obs.publishedFamily === "aibi" && obs.category === "other") {
      const original = pick("aibi");
      if (original || (correction && /\bemo(?: ?[12])?\b/.test(previous))) return original;
      return pick("otherRobot");
    }
    if (!correction && (obs.publishedFamily === "emo" || obs.category === "desktop_robot"))
      return pick("emo");
  }
  if (correction || obs.category !== "other") return;
  if (model) {
    if (/^(?:amazon )?(?:alexa )?echo show 8$/.test(model) &&
        /^(?:pantalla|dispositivo|altavoz|parlante|echo show)\b/.test(noun) &&
        !available.some(r => /\becho show 8\b/.test(title(r)))) return pick("echo");
    return;
  }
  if (obs.appearance === "kids_camera" && /^camara\b/.test(noun)) return pick("kids_camera");
  if (obs.appearance === "convertible_fan" && /^ventilador\b/.test(noun)) return pick("convertible_fan");
  if (obs.appearance === "mist_tower" && /^(?:ventilador|enfriador|aire acondicionado|humidificador)\b/.test(noun))
    return pick("mist_tower") ?? pick("otherCooler");
  if (obs.appearance === "karaoke_mic" && /^microfono\b/.test(noun)) return pick("karaoke_mic");
}
