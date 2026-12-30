import { webContactSchema, webDisplayName } from "./web-contact";

export function quoteWhatsAppContact(name: string, phone: string, number: string) {
  const parsed = webContactSchema.shape.phone.safeParse(phone);
  if (!parsed.success) return null;

  // The schema already adds the country code, including for local Peruvian numbers.
  const digits = parsed.data.slice(1);
  const text = `Hola, te comparto la cotización ${number} en PDF.`;
  return {
    name: webDisplayName(name),
    phone: parsed.data,
    href: `https://wa.me/${digits}?text=${encodeURIComponent(text)}`,
  };
}
