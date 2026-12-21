import { words } from "./astra-policy";

// Features transcribed from reviewed ERP artwork. Bind each observation to
// the actual media revision AND the model. Never read price or stock from artwork.
type Observation = {
  model: RegExp;
  image: string;
  note: string;
  ai?: boolean;
  packaging?: string;
  conflict?: boolean;
};
const reviewed: Record<string, Observation> = {
  N2447: {
    model: /\bemo1\b/,
    image: "1de98bd0c351",
    ai: true,
    note: "Cámara HD, reconocimiento facial y comandos de voz.",
  },
  N2450: {
    model: /\bemo2\b/,
    image: "4641d5ad3666",
    ai: true,
    note: "Reconocimiento facial, comandos de voz y retorno automático a la estación de carga.",
  },
  N2452: {
    model: /\blooi\b/,
    image: "5ea7f5867df4",
    ai: true,
    note: "Usa tu celular, conversa por voz y reconoce gestos y rostros. Compatible con iOS y Android.",
  },
  N2449: {
    model: /\bebo se\b/,
    image: "5c117df19d49",
    note: "Cámara 1080p, audio bidireccional, visión nocturna y control por aplicación.",
  },
  N88: {
    model: /\bm8\b/,
    image: "ac5a04f80643",
    packaging: "verde",
    conflict: true,
    note: "La presentación verde de la M8 indica 20 000 juegos y dos mandos inalámbricos.",
  },
  N452: {
    model: /\bmj36\b/,
    image: "feab16262f34",
    conflict: true,
    note: "Aro de 36 cm con iluminación RGB. El título menciona trípode, pero el empaque comercial indica «solo incluye aro». No puedo garantizar que venga el trípode.",
  },
  N1429: {
    model: /\blt p16\b/,
    image: "7c56fcd526ad",
    note: "La ficha comercial indica visión panorámica de 360°, visión nocturna, detección de movimiento, alarma sonora y luminosa, control por app y resistencia a la intemperie.",
  },
};
export function reviewedArtwork(item: { code: string; name: string; localImageUrl?: string | null }) {
  const record = reviewed[item.code];
  if (!record || !item.localImageUrl?.endsWith("/erp-" + item.code.toLowerCase() + "-" + record.image + ".webp"))
    return;
  const name = words(item.name);
  if (!record.model.test(name)) return;
  // The price panels are omitted by the reviewed photo renderer. Resolve only
  // the confirmed ERP presentation. Any other bundle remains under review.
  if (item.code === "N88" && /\b20000 juegos modelo m8 color verde lite gamepad m8\b/.test(name))
    return { ...record, conflict: false, note: "Game Stick M8 Lite con dos mandos inalámbricos y conexión HDMI. La presentación verde anuncia 20 000 juegos." };
  if (item.code === "N452" && /^(?:n452 )?tripode aro de luz de 36cm rgb mj36(?: cod mj36)?$/.test(name))
    return { ...record, conflict: false, note: "El pack MJ36 incluye el aro de luz RGB de 36 cm y el trípode. El celular y la cámara son ilustrativos." };
  return record;
}
