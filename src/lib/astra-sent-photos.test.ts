import test from "node:test";
import assert from "node:assert/strict";
import { channels, defaults, type Evidence } from "./astra-policy";
import { photoDelivery } from "./astra-photo-delivery";
import { SentPhotos, applyPhotoFilter, localReceipts, messengerReceipts } from "./astra-sent-photos";
import { messengerPhotoHistory } from "./astra-review";
import { photoIntent, photoSubject } from "./astra-photo-request";
import { photoUploadName } from "./astra-photo-id";
import { catalogPhotoUrls } from "./telegram-product-image";
import { whatsappDraft, type Turn } from "./whatsapp-draft";
import { productGallery } from "./astra-gallery";
import { quoteOptions } from "./astra-product-quote";
import { mapAssistantProduct } from "./shop-assistant";
import type { CatalogIdentity } from "./catalog-query";

const urls = (code: string) => catalogPhotoUrls(code, { localImageUrl: "/uploads/products/" + code + "-front.jpg",
  media: ["side", "box"].map(view => ({ type: "IMAGE", url: "/uploads/products/" + code + "-" + view + ".jpg" })) });
const [front, side, box] = urls("N22");
const e: Evidence = { recognized: true, history: 2, reason: "", writer: "", products: [
  { code: "N22", name: "Ventilador", price: "S/ 45.00", photo: front, extraPhotos: [side, box] },
] };
const confirmed = { messageType: "IMAGE", direction: "OUTBOUND", status: "sent", content: "", mediaUrl: front };
const social = { messageType: "outgoing", id: "9", contactInboxId: "1", sourceId: "mid.example",
  text: "Texto editado", createdAt: new Date().toISOString(), deletedAt: null, sendError: null };

test("only verified outbound images count, including older primary URLs, never attempts or received images", async () => {
  const sent = new SentPhotos();
  sent.add(localReceipts(["failed", "pending", "uncertain", "deleted", "accepted"].map(status => ({ ...confirmed, status }))));
  sent.add(localReceipts([{ ...confirmed, direction: "INBOUND" }, { ...confirmed, messageType: "TEXT" }]));
  const messenger = { ...social, attachments: [{ id: "1", name: await photoUploadName("N22", front), url: null }] };
  sent.add(messengerReceipts([{ ...messenger, sendError: "failed" }, { ...messenger, deletedAt: "now" },
    { ...messenger, messageType: "incoming" }, { ...messenger, sourceId: null }]));
  assert.deepEqual(sent.filter(e).products, e.products);
  sent.add(localReceipts([{ ...confirmed, mediaUrl: "/api/telegram/product-image/N22" }]));
  assert.equal(sent.filter(e).products[0].photo, side);
  assert.equal(new SentPhotos().filter(e).products[0].photo, front);
});

test("individual views survive recompression, edited captions, filename normalization and fresh catalog reads", async () => {
  const sent = new SentPhotos();
  const upload = (await photoUploadName("N22", front)).toLowerCase();
  sent.add(localReceipts([{ ...confirmed, status: "read", content: "Cotización editada", mediaUrl: "/uploads/documents/123456789-ab12dc34-" + upload }]));
  sent.add(messengerReceipts([{ ...social, attachments: [{ id: "4", name: await photoUploadName("N22", box), url: null }] }]));
  const filtered = sent.filter(e);
  assert.equal(filtered.products[0].photo, side);
  assert.deepEqual(filtered.products[0].photoViews, [2]);
  assert.equal(filtered.products[0].omitted, 2);
  assert.equal(filtered.products[0].extraPhotos, undefined);
  assert.deepEqual(applyPhotoFilter({ ...filtered, products: e.products }), filtered);
  assert.equal(sent.filter({ ...e, photoIntent: "request" }).products[0].photo, front);
  assert.equal(sent.filter({ ...e, photoIntent: "avoid" }).products[0].photo, null);
  assert.equal(sent.filter({ ...e, products: [{ ...e.products[0], photo: front.replace("front", "new") }] }).products[0].photo, front.replace("front", "new"));
  const old = new SentPhotos();
  old.add([{ name: "N22.jpg", caption: "N22 · Vista 2" }, { name: "other.jpg", caption: "N22 · Vista 3" }]);
  assert.deepEqual(old.filter(e).products[0].extraPhotos, [box]);
});

test("an explicit request applies only to this turn and can target just one model", () => {
  for (const text of ["Mándame otra vez las fotos", "me las reenvías", "quiero ver las imágenes", "foto del N22", "Reenvíame la del N22", "envíamelas nuevamente"]) {
    assert.equal(photoIntent(text), "request", text);
  }
  for (const text of ["para casa", "ya vi las fotos", "¿Cuál es el de la foto?", "te envío una foto", "¿tiene cámaras de fotos?", "Solo quiero saber el precio"]) {
    assert.equal(photoIntent(text), "normal", text);
  }
  for (const text of ["no me envíes más fotos", "solo texto", "sin fotos por favor"]) assert.equal(photoIntent(text), "avoid");
  assert.equal(photoSubject("Mándame otra vez la foto del N22"), "n22");
});

test("Messenger can find a sent view beyond the customer context and stops when all matching views are accounted for", async () => {
  const h = messengerPhotoHistory();
  h.observe({ data: [], nextCursor: "older" });
  let reads = 0;
  const sent = await h.load(e, async cursor => {
    reads++;
    assert.equal(cursor, "older");
    const attachments = await Promise.all([front, side, box].map(async (photo, i) => ({
      id: String(i), name: await photoUploadName("N22", photo), url: null,
    })));
    return { data: [{ ...social, attachments }], nextCursor: "end" };
  });
  assert.equal(reads, 1);
  assert.equal(sent.filter(e).products[0].photo, null);
});

const products: CatalogIdentity[] = Array.from({ length: 27 }, (_, i) => ({
  code: "V" + i, name: i < 9 ? "Ventilador de mesa" : "Ventilador de carro",
  id: "id" + i, externalCode: null, brand: null, unitPrice: 35 + i, category: "Ventiladores", stockUnits: 4, isVisible: true,
}));
const refresh = async (rows: CatalogIdentity[]) => rows.map(r => {
  const item = { ...r, slug: "ventilador", description: null, technicalSpecs: null, localImageUrl: "/uploads/products/" + r.code + "-front.jpg",
    unitPrice: Number(r.unitPrice), wholesaleMinQty: 3, wholesalePrice: null, boxPrice: null, unitsPerBox: null };
  return { ...mapAssistantProduct(item, "S/"), catalogPhotos: catalogPhotoUrls(r.code, item) };
});

test("27 sent then 'para casa' suggests only text, partial sends suggest only unseen photos and an explicit request restores just the matching set", async () => {
  for (const channel of channels) {
    const customer = (content: string, id: string): Turn => ({ content, id, direction: "INBOUND", senderType: "CUSTOMER",
      messageType: "TEXT", status: "sent", createdAt: new Date() });
    const replies = products.map((r, i): Turn => ({ ...customer("Precio editado", "file" + i), direction: "OUTBOUND",
      senderType: "AGENT", outgoingPhoto: true }));
    const ask = async (message: string, sent: number) => {
      const thread = [customer(message, "now"), ...replies, customer("¿Tiene ventiladores?", "first")];
      const history = new SentPhotos();
      for (const r of products.slice(0, sent)) {
        const url = urls(r.code)[0];
        const name = await photoUploadName(r.code, url);
        if (channel === "MESSENGER") history.add(messengerReceipts([{ ...social, attachments: [{ id: "2", name, url: null }] }]));
        else history.add(localReceipts([{ ...confirmed, mediaUrl: channel === "WEB" ? url :
          "/uploads/documents/1837667211233-216abcde-" + name.toLowerCase() }]));
      }
      let ev: Evidence | undefined;
      const out = await whatsappDraft({ channel, conversationId: "private", messageId: "now" }, {
        enabled: async () => true, readThread: async () => thread, compose: async () => assert.fail(),
        findFacts: async input => (await productGallery(input.message, async () => products, refresh, input.recentMessages))!,
      }, { ...defaults, corrections: false }, value => { ev = value; }, async () => history);
      assert.equal(out.status, 200);
      assert.ok(ev);
      if (ev.comparison) {
        const cards = await refresh(products.filter(r => ev!.products.some(p => p.id === r.id)));
        const current = quoteOptions(cards, ev, defaults);
        const preview = photoDelivery(current.text, applyPhotoFilter(current.evidence));
        assert.deepEqual(preview.evidence.products, ev.products);
        assert.equal(preview.text, out.text);
      }
      return { text: out.text, codes: ev.products.filter(p => p.photo).map(p => p.code), count: ev.products.length };
    };
    const ten = await ask("¿Tiene ventiladores?", 17);
    assert.equal(ten.codes.length, 10);
    assert.doesNotMatch(ten.text, /https:/);
    const eleven = await ask("¿Tiene ventiladores?", 16);
    assert.equal(eleven.codes.length, 0);
    assert.ok(eleven.text.includes("https://tiendavirtualsuper.com/?category=ventiladores"));
    const home = await ask("para casa", 27);
    assert.equal(home.count, 9);
    assert.deepEqual(home.codes, []);
    assert.match(home.text, /Para casa/);
    assert.deepEqual((await ask("para casa", 7)).codes, ["V7", "V8"]);
    assert.equal((await ask("para casa", 0)).codes.length, 9);
    assert.equal((await ask("Reenvíame las fotos de los de casa", 27)).codes.length, 9);
    assert.deepEqual((await ask("Reenvíame la foto del V4", 27)).codes, ["V4"]);
    for (const msg of ["Me puede mandar las fotos de nuevo", "Me las puedes reenviar", "Reenvía las fotos de esos modelos",
      "Puedes mandarme otra vez las fotos de los que me mostraste", "Envíame las fotos nuevamente"]) {
      const resend = await ask(msg, 27);
      assert.equal(resend.codes.length, 0, msg);
      assert.ok(resend.text.includes("https://tiendavirtualsuper.com/?category=ventiladores"), msg);
    }
    assert.deepEqual((await ask("Solo texto para casa", 0)).codes, []);
  }
});
