import assert from "node:assert/strict";
import test from "node:test";
import { quoteWhatsAppContact } from "./quote-whatsapp";

test("abre el chat del cliente sin incluir enlaces privados ni identificadores web", () => {
  for (const phone of ["900 000 001", "51900000001", "(+51) 900-000-001"]) {
    const contact = quoteWhatsAppContact("Ana · WEB-123456789A", phone, "COTW-123");
    assert.ok(contact);
    assert.equal(contact.name, "Ana");
    assert.equal(contact.phone, "+51900000001");
    const url = new URL(contact.href);
    assert.equal(url.origin + url.pathname, "https://wa.me/51900000001");
    assert.deepEqual([...url.searchParams], [["text", "Hola, te comparto la cotización COTW-123 en PDF."]]);
  }
});

test("conserva el prefijo de celulares internacionales incluso con nueve dígitos", () => {
  const contact = quoteWhatsAppContact("Cliente", "+47 123 4567", "COT-1");
  assert.equal(new URL(contact!.href).pathname, "/471234567");
});

test("evita abrir un chat con un teléfono ambiguo o inválido", () => {
  for (const phone of ["", "WEB-900000001", "1234", "000000000", "+51 9123", "900000001 / 900000002"]) {
    assert.equal(quoteWhatsAppContact("Cliente", phone, "COT-1"), null);
  }
});
