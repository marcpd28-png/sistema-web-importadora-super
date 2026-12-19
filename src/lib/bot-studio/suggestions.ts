import type { Channel } from "./logic";

export const categories = {
  product: "Producto o modelo",
  price: "Precio o stock",
  delivery: "Envíos y recojo",
  handoff: "Derivación a una persona",
  other: "Otra respuesta",
} as const;

export type Suggestion = {
  id: string;
  channel: Channel;
  category: keyof typeof categories;
  question: string;
  reply: string;
  createdAt: string;
  advisor: { name: string } | null;
};

// The original transcript stays in the inbox. These checks supplement the
// advisor's manual removal of names, addresses and other personal details.
export function hasContactDetails(value: string) {
  return /@|https?:\/\/|www\.|(?:\d[\s().+-]*){7}/i.test(value);
}
