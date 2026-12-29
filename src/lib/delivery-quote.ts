// Price list supplied by the store. Only district and price come from the flyer.
// Both checkout and the server use this list. The client never supplies a freight amount.
const prices = [
  [
    1000,
    [
      "Magdalena del Mar",
      "San Miguel",
      "Pueblo Libre",
      "Jesús María",
      "Miraflores",
      "San Isidro",
      "Surquillo",
      "San Borja",
      "Cercado de Lima",
      "La Victoria",
      "Rímac",
      "San Luis",
      "El Agustino",
      "Santa Anita",
      "Independencia",
      "Santiago de Surco",
      "Cercado del Callao",
      "Bellavista",
      "Carmen de la Legua Reynoso",
      "La Perla",
      "San Martín de Porres",
      "Chorrillos",
      "Los Olivos",
    ],
  ],
  [
    1200,
    [
      "Comas",
      "Ate",
      "La Molina",
      "San Juan de Lurigancho",
      "San Juan de Miraflores",
      "Villa María del Triunfo",
      "Villa El Salvador",
    ],
  ],
  [
    1500,
    [
      "La Punta",
      "Carabayllo",
      "Puente Piedra",
      "Ancón",
      "Santa Rosa",
      "Lurigancho (Chosica)",
      "Chaclacayo",
      "Cieneguilla",
      "Lurín",
      "Pachacámac",
      "Punta Hermosa",
      "Punta Negra",
      "San Bartolo",
      "Santa María del Mar",
      "Pucusana",
      "Mi Perú",
    ],
  ],
  [null, ["Barranco", "Breña", "Lince", "Ventanilla"]],
] as const;

const aliases: Record<string, string> = {
  "Cercado de Lima": "Lima Cercado Centro de Lima Lima Centro",
  "Cercado del Callao": "Callao Cercado",
  "San Juan de Lurigancho": "SJL",
  "San Juan de Miraflores": "SJM",
  "San Martín de Porres": "SMP San Martin de Porras",
  "Villa María del Triunfo": "VMT",
  "Villa El Salvador": "VES",
  "Santiago de Surco": "Surco",
  Ate: "Ate Vitarte",
  "Magdalena del Mar": "Magdalena",
};
const callao = new Set([
  "Bellavista",
  "Carmen de la Legua Reynoso",
  "Cercado del Callao",
  "La Perla",
  "La Punta",
  "Mi Perú",
  "Ventanilla",
]);
export const storePickup = {
  address: "Av. Abancay 752, Cercado de Lima",
  map: "https://www.google.com/maps/search/?api=1&query=Avenida+Abancay+752%2C+Centro+de+Lima",
};

export type Destination = { name: string; area: string; price: number | null; keys: string };
const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export function destination(name: string, area: string, price: number | null = null, alias = ""): Destination {
  return { name, area, price, keys: normalize([name, alias, area].join(" ")) };
}
export const districts: Destination[] = prices
  .flatMap(([price, names]) =>
    names.map((name) => destination(name, callao.has(name) ? "Callao" : "Lima", price, aliases[name])),
  )
  .sort((a, b) => a.name.localeCompare(b.name, "es"));

export function searchDestinations(rows: Destination[], query: string) {
  const q = normalize(query);
  if (!q) return rows;
  const parts = q.split(" ");
  const rank = (row: Destination) =>
    normalize(row.name) === q ? 0 : row.keys.startsWith(q) ? 1 : row.keys.includes(" " + q + " ") ? 2 : 3;
  return rows.filter((d) => parts.every((p) => d.keys.includes(p))).sort((a, b) => rank(a) - rank(b));
}
export type DeliveryMode = "lima" | "pickup" | "shalom";
export type Selection =
  | { mode: "pickup" }
  | { mode: "lima"; district: string; address: string }
  | {
      mode: "shalom";
      destination: string;
      agency: string;
      quote: ShalomQuote | null;
      quantity: number;
      code?: "L84" | "DEMO-M" | "N2564";
    };

export type ShalomQuote = {
  agency: string;
  quantity: number;
  origin: string;
  amount: number;
  days: number | null;
  service: "Terrestre";
  size: "M" | "custom";
  parcel?: { code: string; length: number; width: number; height: number; kg: number };
  readAt: number;
};
export const quoteValidity = 5 * 60000;
export function validRate(
  q: ShalomQuote | null,
  agency: string,
  quantity: number,
  now = Date.now(),
  code: string = "DEMO-M",
) {
  return (
    !!q &&
    !!agency &&
    q.agency === agency &&
    q.quantity === quantity &&
    q.service === "Terrestre" &&
    (code === "L84"
      ? q.size === "custom" &&
        quantity === 1 &&
        q.parcel?.code === code &&
        q.parcel.length === 48 &&
        q.parcel.width === 38 &&
        q.parcel.height === 29 &&
        q.parcel.kg === 11.2
      : code === "DEMO-M" && q.size === "M" && !q.parcel) &&
    Number.isSafeInteger(q.amount) &&
    q.amount > 0 &&
    q.amount <= 99999999 &&
    Number.isFinite(q.readAt) &&
    q.readAt <= now + 5000 &&
    now - q.readAt < quoteValidity
  );
}
export const shalomTransferCents = 1000;
export const shalomFreeFromCents = 30000;
export const shalomTransferOffer = `Traslado a Shalom por S/ ${shalomTransferCents / 100}, gratis desde S/ ${shalomFreeFromCents / 100}.`;

export function shalomFee(subtotalCents: number) {
  return subtotalCents > 0 && subtotalCents < shalomFreeFromCents ? shalomTransferCents : 0;
}

export function quoteDelivery(subtotal: number, choice: Selection) {
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) throw new RangeError("Revisa el subtotal");
  if (choice.mode === "shalom") {
    // Super collects the warehouse transfer. The carrier collects its freight separately.
    const ready =
      subtotal > 0 &&
      !!choice.destination.trim() &&
      !!choice.agency.trim() &&
      Number.isSafeInteger(choice.quantity) &&
      choice.quantity > 0;
    const atAgency =
      ready && validRate(choice.quote, choice.agency, choice.quantity, undefined, choice.code)
        ? choice.quote!.amount
        : null;
    const fee = ready ? shalomFee(subtotal) : null;
    return { total: fee === null ? null : subtotal + fee, fee, atAgency, review: !ready };
  }
  const fee = choice.mode === "pickup" ? 0 : (districts.find((d) => d.name === choice.district)?.price ?? null);
  return { fee, total: fee === null ? null : subtotal + fee, review: fee === null };
}
// Peru observes UTC−5. Use the order timestamp, not the browser's local calendar.
export function dispatchDay(placedAt: Date) {
  const next = new Date(+placedAt - 5 * 3600000 + 86400000);
  return new Intl.DateTimeFormat("es-PE", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(
    next,
  );
}
