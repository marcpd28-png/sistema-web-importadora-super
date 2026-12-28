import { z } from "zod";

export function webDisplayName(name: string) {
  return name.replace(/ · WEB-[A-F0-9]{10}$/i, "").trim();
}

export const webName = z.string().trim().min(2).max(100)
  .regex(/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ._'’-]*$/u)
  .regex(/\p{L}/u)
  .refine(value => !/^(?:chat(?: *web)?|web|visitante(?: web)?|sin nombre|(?:visitante )?web-[a-f0-9]{10})$/i.test(value));

export const webContactSchema = z.object({
  name: webName,
  phone: z.string().trim().min(1).max(30).transform(value => value.replace(/[ ()-]/g, ""))
    .refine(value => /^(?:(?:\+?51)?9\d{8}|\+(?!51)[1-9]\d{7,14})$/.test(value))
    .transform(value => value.startsWith("+") ? value : "+" + (value.length === 9 ? "51" : "") + value),
  location: z.string().trim().max(100).optional(),
}).strict();

export type WebContact = z.infer<typeof webContactSchema>;
export const contactHint = "Escribe tu nombre y un celular válido. En Perú usa 9 dígitos que empiecen con 9. Para otro país incluye el prefijo con +.";
