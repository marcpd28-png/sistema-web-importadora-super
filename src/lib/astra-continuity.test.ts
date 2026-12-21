import assert from "node:assert/strict";
import test from "node:test";
import { prepareDraft } from "./astra-decision";
import { channels, defaults } from "./astra-policy";
import { guidanceSources } from "./astra-guidance";
import { reviewFacts } from "./super-bot";
import { mapAssistantProduct } from "./shop-assistant";

const row = (code: string, name: string, stockUnits = 0) => ({
  code,
  id: code,
  name,
  unitPrice: 99,
  wholesalePrice: 75,
  wholesaleMinQty: 3,
  unitsPerBox: 12,
  boxPrice: 720,
  stockUnits,
  isVisible: stockUnits > 0,
  externalCode: null,
  brand: null,
  technicalSpecs: null,
  category: "Accesorios",
  localImageUrl: null,
  description: null,
  slug: code,
});
const rows = [
  row("A567", "Cargador inalámbrico 6 en 1 BXD07"),
  row("A568", "Cargador para auto 6 en 1", 9),
  row("M993", "Pantalla interactiva Android 32 pulgadas HPW-32"),
  row("PC980", "Teclado inalámbrico", 100),
  row("J112", "Consola portátil K7 de 20000 juegos", 8),
  row("R213", "Aire acondicionado", 0),
];
const deps = {
  findFacts: async (...args: Parameters<typeof reviewFacts>) => {
    void args;
    return { text: "Sin resultados" };
  },
  compose: async () => assert.fail("no usar redacción libre"),
  guidance: {
    ...guidanceSources,
    identities: async () => rows,
    refs: async () => [],
    alternateRows: async (code: string) =>
      rows.filter((r) => r.name.includes(code) || (code === "AC-30" && r.code === "R213")),
    refresh: async (items: { code: string }[]) =>
      rows.filter((r) => r.isVisible && items.some((i) => i.code === r.code)).map((r) => mapAssistantProduct(r, "S/")),
  },
};
for (const channel of channels) {
  const answer = async (prev: string, ask: string, message: string) => {
    const result = await prepareDraft(
      {
        channel,
        message,
        recentMessages: [
          { role: "user", text: prev },
          { role: "assistant", text: ask },
        ],
      },
      deps,
      defaults,
    );
    assert.equal(result.status, 200);
    return result.text;
  };
  test(channel + " exige que coincidan código, modelo y presentación antes de cotizar", async () => {
    const check = (variant: string) => answer("¿Qué precio tiene la consola verde?", "¿Cuál es el código?", variant);
    const yes = await check("Es la K7 de 20000 juegos, código J112.");
    assert.match(yes, /J112/);
    assert.match(yes, /S\//);
    for (const variant of ["Es la K8 de 20000 juegos, código J112.", "Es la K7 de 900 juegos, código J112."]) {
      const no = await check(variant);
      assert.match(no, /no coincide/);
      assert.doesNotMatch(no, /S\//);
    }
  });
  test(channel + " conserva variante, tipo y modalidad", async () => {
    const t = await answer(
      "Precio por mayor del cargador 6en1 de TikTok",
      "¿Para auto o inalámbrico?",
      "El inalámbrico.",
    );
    assert.match(t, /inalámbrico/i);
    assert.match(t, /6 en 1/);
    assert.match(t, /por mayor/);
    assert.match(t, /agotad|sin stock|no está disponible/i);
    assert.doesNotMatch(t, /A568|PC980|S\//);
  });
  test(channel + " reconoce el modelo dentro de una aclaración y evita repetir la pregunta", async () => {
    const t = await answer("Pantalla 32 pulgadas", "¿Qué modelo indica la etiqueta?", "Es HPW-32.");
    assert.match(t, /HPW-32/i);
    assert.match(t, /no está disponible|agotad/i);
    assert.doesNotMatch(t, /S\//);
    const missing = await answer(
      "Ficha del encendedor QW-987",
      "¿Código de la tienda o etiqueta?",
      "La etiqueta dice QW-987",
    );
    assert.match(missing, /QW-987/);
    assert.doesNotMatch(missing, /foto de la etiqueta|PC980|S\//);
  });
  test(channel + " no toma el precio de una alternativa para una caja de un agotado", async () => {
    const t = await answer("¿Es más barato el AC-30 por mayor?", "Sin stock.", "¿Y si llevo 12 del AC-30?");
    assert.match(t, /AC-30/);
    assert.doesNotMatch(t, /S\//);
    assert.doesNotMatch(t, /caja completa/i);
  });
}
