import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";
import type { Prisma } from "@prisma/client";
import { planCart } from "./astra-chat-cart";
import { followUpField, photoQuestion } from "./astra-product-specs";
import { getPhotoTranscripts } from "./catalog-photo-text";

test("Superbot conserva el modelo y la pregunta al elegir entre varias fichas", async () => {
  const rows = [
    { code: "N2564", name: "Masajeador", specifications: [
      { name: "Característica 4", value: "Funcionamiento silencioso." },
      { name: "Batería", value: "Recargable de larga duración" },
    ] },
    { code: "O843", name: "Tablet", specifications: [
      { name: "Pantalla", value: "10,1 pulgadas HD+ IPS" },
      { name: "Memoria RAM", value: "4 GB físicos y hasta 8 GB de ampliación virtual" },
      { name: "Almacenamiento", value: "64 GB" },
    ] },
  ].map(row => ({
    ...row, id: row.code, unitPrice: 77, stockUnits: 5, documents: [],
    digitalProfile: { status: "PUBLICADA" },
    technicalSpecs: row.specifications.map(s => "- **" + s.name + ":** " + s.value).join("\n"),
  }));
  const tx = { product: { findFirst: async ({where}: {where: {code: string}}) =>
    rows.find(row => row.code === where.code) } } as unknown as Prisma.TransactionClient;
  for (const channel of ["WEB", "WHATSAPP", "MESSENGER"] as const) {
    const cart = {choices: ["N2564"]};
    const sound = await planCart(tx, channel, "¿Hace ruido?", "P001", cart);
    assert.match(sound?.text ?? "", /Funcionamiento silencioso\./);
    const autonomy = await planCart(tx, channel, "¿Cuánto dura su batería?", "P001", sound?.cart);
    assert.match(autonomy?.text ?? "", /N2564 no confirma cuántas horas/);
    const ask = await planCart(tx, channel, "¿De cuánto es la pantalla?", "P001", {choices:["O843","N2564"]});
    assert.equal(ask?.cart.detailChoice, true);
    const screen = await planCart(tx, channel, "1", "P001", ask.cart);
    assert.match(screen?.text ?? "", /Pantalla 10,1 pulgadas HD\+ IPS/);
    assert.equal(screen?.cart.webOrder, undefined);
    for (const choice of ["la primera", "O843"]) {
      const picked = await planCart(tx, channel, choice, "P001", ask.cart);
      assert.match(picked?.text ?? "", /Pantalla 10,1 pulgadas HD\+ IPS/);
      assert.equal(picked?.cart.webOrder, undefined);
    }
    const memory = await planCart(tx, channel, "¿Cuánta memoria tiene?", "P001", screen?.cart);
    assert.match(memory?.text ?? "", /4 GB físicos.*8 GB de ampliación virtual.*64 GB/);
    assert.deepEqual(memory?.cart.choices, ["O843"]);
  }
  for (const q of ["memoria", "quiero una pantalla para proyector", "hace ruido el n875", "suena fuerte"]) {
    assert.equal(followUpField(q), undefined);
  }
  rows[0].digitalProfile.status = "BORRADOR";
  const draft = await planCart(tx, "WEB", "¿Hace ruido?", "P001", {choices:["N2564"]});
  assert.doesNotMatch(draft?.text ?? "", /silencioso/);
  rows[0].digitalProfile.status = "PUBLICADA";
  rows[0].technicalSpecs = "- **Característica 4:** Otras características";
  const conflict = await planCart(tx, "WEB", "¿Hace ruido?", "P001", {choices:["N2564"]});
  assert.match(conflict?.text ?? "", /no confirma el nivel de ruido/);
});

test("Consultas breves conservan la característica impresa y exigen una cantidad explícita", async () => {
  const values = ["Tres aspas metálicas", "Altura ajustable", "Batería recargable.", "Carga rápida de 20 W", "Puertos USB laterales"];
  const specifications = values.map((value, i) => ({ name: "Característica " + (i + 1), value }));
  const row = {
    id: "test", name: "Ventilador", code: "N2479", unitPrice: 50, stockUnits: 5, documents: [],
    digitalProfile: { status: "PUBLICADA" }, specifications,
    technicalSpecs: specifications.map(s => "- **" + s.name + ":** " + s.value).join("\n"),
  };
  const tx = { product: { findFirst: async () => row } } as unknown as Prisma.TransactionClient;
  for (const channel of ["MESSENGER", "WHATSAPP"] as const) {
    const ask = async (q: string) => (await planCart(tx, channel, q, "P-1234567890", { choices: ["N2479"] }))?.text ?? "";
    assert.match(await ask("¿Cuántas aspas tiene?"), /Tres aspas metálicas/);
    assert.match(await ask("¿Se puede ajustar la altura?"), /Altura ajustable/);
    assert.match(await ask("¿Se puede recargar?"), /Batería recargable\.\n/);
    assert.match(await ask("¿Es de carga rápida?"), /Carga rápida de 20 W/);
    assert.equal(await ask("¿Cuántos puertos USB tiene?"), "");
    assert.equal(await ask("¿Se puede recargar el N417?"), "");
  }
});

test("Texto de la foto en campos publicados, con seguimiento y ficha completa", async () => {
  const values = [
    "Cuello flexible ajustable",
    "Interruptor en la base",
    "Luz LED",
    "Base giratoria",
    "Botón de encendido",
    "Diseño plegable",
    "Precio de oferta 20 soles",
  ];
  const specifications = values.map((value, i) => ({ name: "Característica " + (i + 1), value }));
  const p = {
    id: "id",
    code: "N417",
    name: "Lámpara de escritorio",
    unitPrice: 40,
    stockUnits: 10,
    wholesalePrice: 30,
    wholesaleMinQty: 3,
    documents: [],
    digitalProfile: { status: "PUBLICADA" },
    specifications,
    technicalSpecs: specifications.map((s) => "- **" + s.name + ":** " + s.value).join("\n"),
  };
  const tx = { product: { findFirst: async () => p } } as unknown as Prisma.TransactionClient;
  const ask = (text: string) => planCart(tx, "MESSENGER", text, "P-1234567890", { choices: ["N417"] });
  const all = (await ask("Todas las características del N417"))?.text;
  assert.ok(all);
  assert.match(all, /Cuello flexible ajustable/);
  assert.match(all, /Diseño plegable/);
  assert.doesNotMatch(all, /Característica 6|oferta/);
  assert.match((await ask("¿Tiene cuello flexible?"))?.text ?? "", /Cuello flexible ajustable/);
  assert.match((await ask("¿Es plegable?"))?.text ?? "", /Diseño plegable/);
  assert.equal(await ask("¿Tiene sensor de movimiento?"), undefined);
  assert.equal(await ask("¿Tiene cuello flexible el N919?"), undefined);
  p.technicalSpecs = "";
  assert.equal(await ask("¿Es plegable?"), undefined);
  for (const q of ["tiene precio", "es gratis", "tiene otro", "tiene sensor o control", "es sin bateria"])
    assert.equal(photoQuestion(q), undefined);
});
test("El editor identifica la fuente actual y separa una foto sustituida", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "ficha-"));
  try {
    const hash = (v: string) => createHash("sha256").update(v).digest("hex");
    const product = {
      id: "abc",
      code: "N417",
      localImageUrl: "/uploads/products/n417.webp",
      media: [],
      variants: [],
    };
    await mkdir(path.join(root, "features"));
    await mkdir(path.join(root, "uploads", "products"), { recursive: true });
    const photo = path.join(root, product.localImageUrl);
    await writeFile(photo, "version1");
    await writeFile(
      path.join(root, "features", hash(product.id) + ".json"),
      JSON.stringify({
        version: 1,
        id: product.id,
        code: product.code,
        photos: [
          {
            url: product.localImageUrl,
            hash: hash("version1"),
            heading: true,
            text: "Luz LED",
            alternatives: [],
            note: "",
          },
        ],
      }),
    );
    assert.equal((await getPhotoTranscripts(product, root, root))[0].current, true);
    assert.deepEqual(await getPhotoTranscripts({ ...product, code: "X" }, root, root), []);
    await writeFile(photo, "version2");
    assert.equal((await getPhotoTranscripts(product, root, root))[0].current, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Una propiedad impresa puede responder a tiene, pero no demuestra un accesorio en caja", async () => {
  const p = {
    id: "n417",
    code: "N417",
    name: "Lámpara",
    stockUnits: 5,
    unitPrice: 15,
    wholesaleMinQty: 3,
    wholesalePrice: 12,
    documents: [],
    digitalProfile: { status: "PUBLICADA" },
    specifications: [{ name: "Característica 1", value: "Base estable y resistente" }],
    technicalSpecs: "- **Característica 1:** Base estable y resistente",
  };
  const tx = { product: { findFirst: async () => p } } as unknown as Prisma.TransactionClient;
  for (const channel of ["MESSENGER", "WHATSAPP"] as const) {
    const ask = (q: string) => planCart(tx, channel, q, "P-1234567890", { choices: ["N417"] });
    assert.match((await ask("¿Tiene base estable?"))?.text ?? "", /Base estable y resistente/);
    assert.doesNotMatch((await ask("¿Tiene base?"))?.text ?? "", /incluye/);
    assert.equal(await ask("¿Incluye base?"), undefined);
    assert.equal(await ask("¿Tiene base giratoria?"), undefined);
  }
});

test("La pregunta de seguimiento por el mando usa el contenido confirmado del modelo activo", async () => {
  const row = {
    id: "n2545",
    code: "N2545",
    name: "Foco ventilador 48 W",
    stockUnits: 4,
    unitPrice: 40,
    wholesaleMinQty: 3,
    wholesalePrice: 30,
    documents: [],
    digitalProfile: { status: "PUBLICADA" },
    specifications: [
      { name: "Incluye", value: "Un foco ventilador Opalux de 48 W y un control remoto" },
      { name: "Característica 1", value: "Control remoto multifunción" },
    ],
    technicalSpecs:
      "- **Incluye:** Un foco ventilador Opalux de 48 W y un control remoto\n- **Característica 1:** Control remoto multifunción",
  };
  const tx = { product: { findFirst: async () => row } } as unknown as Prisma.TransactionClient;
  for (const channel of ["WHATSAPP", "MESSENGER"] as const) {
    const answer = await planCart(tx, channel, "¿Tiene control remoto?", "P-1234567890", {
      choices: ["N2545"],
    });
    assert.match(answer?.text ?? "", /N2545.*incluye.*control remoto/);
    assert.equal(
      await planCart(tx, channel, "¿Tiene micrófono?", "P-1234567890", { choices: ["N2545"] }),
      undefined,
    );
  }
});
