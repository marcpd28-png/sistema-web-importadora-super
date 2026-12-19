import assert from "node:assert/strict";
import test from "node:test";
import type { Evidence } from "./astra-policy";
import { deliverSuggestion, suggestionItems, type ModelList, type Photo } from "./astra-suggestion";

const product = (code: string) => ({
  id: code, name: "Ventilador", code, price: "S/ 49.00", stock: 7,
  photo: "/api/telegram/product-image/" + code,
});
const plain: Evidence = { products: [], reason: "Nota interna", writer: "Tienda", history: 1, batchDigest: "v1" };
const quote: Evidence = {
  ...plain, products: [product("N20"), product("N21")],
  resolution: { type: "products", groups: [{ kind: "code", codes: ["N20", "N21"] }] },
};
function list(evidence = quote, channel: ModelList["target"]["channel"] = "WHATSAPP", text = "N20 y N21 a S/ 49.") {
  return { target: { channel, conversationId: "test", messageId: "latest" }, evidence, revision: 1,
    text, products: suggestionItems(evidence, text) };
}

test("Una cotización se muestra una vez y solo se incluyen las fotos de la respuesta", () => {
  const text = "Precio y condiciones";
  const parts = suggestionItems(quote, text);
  assert.deepEqual(parts.map(p => p.caption), [text, "N21"]);
  assert.deepEqual(parts.map(p => p.photo), quote.products.map(p => p.photo));
  for (const evidence of [plain, { ...plain, products: quote.products }, { ...quote, photoIntent: "avoid" as const },
      { ...quote, catalogLink: { photos: 11, url: "https://example.invalid" } }]) {
    assert.deepEqual(suggestionItems(evidence, text).map(p => [p.caption, p.photo]), [[text, null]]);
  }
  const extra = "/api/catalogo/fotos/4e3230/box.jpg";
  const gallery = { ...plain, comparison: true, gallerySummary: true, products: [
    { ...product("N20"), extraPhotos: [extra], caption: "Modelo 1" }, { ...product("N21"), caption: "Modelo 2" },
  ] };
  assert.deepEqual(suggestionItems(gallery, text).map(p => p.caption), [text, "Modelo 1", "N20 · Vista 2", "Modelo 2"]);
});

test("Un clic envía el texto y cada foto en orden por el transporte de su canal", async t => {
  for (const channel of ["WEB", "WHATSAPP", "MESSENGER"] as const) {
    for (const e of [plain, { ...plain, recognized: true, products: [product("N20")] }, quote]) {
      const draft = list(e, channel, e === plain ? "¿Cuál es el motivo de tu consulta?" : "Opciones verificadas");
      const calls: [string, Photo | undefined][] = [];
      let reads = 0;
      const mock = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
        if (url !== "/api/admin/astra-draft") return new Response("jpeg", { headers: { "Content-Type": "image/jpeg" } });
        assert.deepEqual(JSON.parse(String(init.body)), draft.target);
        reads++;
        return Response.json(draft);
      });
      const result = await deliverSuggestion(draft, new AbortController(), async (text, photo) => {
        calls.push([text, photo]);
      }, () => {});
      mock.mock.restore();
      assert.equal(result, undefined);
      assert.equal(reads, 1);
      assert.deepEqual(calls.map(([text]) => text), e === quote ? [draft.text, "N21"] : [draft.text]);
      if (!e.products.length) assert.equal(calls[0][1], undefined);
      for (const [i, item] of e.products.entries()) {
        const photo = calls[i][1];
        if (channel === "WEB") assert.equal(photo, item.photo);
        else {
          assert.ok(photo instanceof File && photo.type === "image/jpeg");
          assert.ok(photo.name.startsWith(item.code + "-apx-"));
        }
      }
    }
  }
});

test("Una foto ausente, un mensaje nuevo o un cambio de precio, texto o versión detienen todo el lote", async t => {
  const draft = list();
  let posts = 0;
  for (const change of ["image", "stale", "text", "price", "version", "digest"]) {
    const mock = t.mock.method(globalThis, "fetch", async (url: string) => {
      if (url !== "/api/admin/astra-draft") return new Response("jpeg", {
        status: change === "image" && url.endsWith("N21") ? 404 : 200, headers: { "Content-Type": "image/jpeg" },
      });
      if (change === "stale") return Response.json({ stale: true }, { status: 409 });
      const update = structuredClone(draft);
      if (change === "text") update.text = "Otra respuesta";
      if (change === "price") update.evidence.products[0].price = "S/ 59.00";
      if (change === "version") update.revision++;
      if (change === "digest") update.evidence.batchDigest = "v2";
      return Response.json(update);
    });
    const result = await deliverSuggestion(draft, new AbortController(), async () => { posts++; }, () => {});
    mock.mock.restore();
    assert.ok(result?.error);
    assert.equal(posts, 0);
  }
});

test("No reintenta una entrega incierta ni sigue enviando al cambiar de chat", async t => {
  const draft = list();
  t.mock.method(globalThis, "fetch", async (url: string) => url === "/api/admin/astra-draft"
    ? Response.json(draft) : new Response("jpeg", { headers: { "Content-Type": "image/jpeg" } }));
  for (const abort of [true, false]) {
    const controller = new AbortController();
    let calls = 0;
    const result = await deliverSuggestion(draft, controller, async () => {
      calls++;
      if (abort) controller.abort();
      else throw new Error("timeout");
    }, () => {});
    assert.equal(result?.stopped, true);
    assert.equal(calls, 1);
  }
});
