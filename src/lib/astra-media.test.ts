import assert from "node:assert/strict";
import test from "node:test";
import { messengerTurns } from "./astra-review";
import type { SocialMessage } from "./social-inbox";
import { defaults, policySchema } from "./astra-policy";
import { normalizeDictation, selectMedia, prepareMediaDraft, quoteMatch, type MediaContext } from "./astra-media";
import { audioKind, cleanImage, readBounded, transcribe } from "./astra-media-files";
import { readFile } from "node:fs/promises";
import type { ShopAssistantProductCard } from "./shop-assistant-types";
import { whatsappDraft } from "./whatsapp-draft";
import { mediaServices } from "./astra-media";

const message: SocialMessage = { id: "42", contactInboxId: "1", text: null, createdAt: new Date().toISOString(),
  messageType: "incoming", sendError: null, deletedAt: null };

test("the worker retains a scoped media id, never a signed download URL or a filename", () => {
  for (const kind of ["image", "audio"]) {
    const [turn] = messengerTurns([{ ...message, attachments: [
      { id: "file", name: "private", mimeType: kind + (kind === "image" ? "/jpeg" : "/aac"), url: "https://example.invalid/secret" },
    ] }]);
    assert.deepEqual(turn.media, { kind, id: "file" });
    assert.doesNotMatch(JSON.stringify(turn), /secret|private/);
  }
});


const ctx: MediaContext = {
  conversationId: "1", channel: "WHATSAPP", messageId: "42", source: { id: "42", media: { id: "42", kind: "audio" } },
  recentMessages: [], message: "Audio", caption: "",
};
const card = {
  id: "1", code: "N1434", name: "Máquina de hielo", stockUnits: 7, unitPrice: "S/ 359.00", unitPriceValue: 359,
  telegramImageUrl: "/api/telegram/product-image/N1434",
} as ShopAssistantProductCard;
const noCall = async () => assert.fail("unexpected service or delivery");
const deps = { findFacts: noCall, compose: noCall };
const services = {
  download: async () => Buffer.from("media fixture"),
  identify: async () => ({ status: "matched" as const, confidence: 0.96, reason: null, product: { ...card, stockUnits: 1 } }),
  lookup: async (code: string) => code === card.code ? card : null,
  transcribe: async () => "Precio de la máquina de hielo, código ene uno cuatro tres cuatro",
};

test("La foto sin coincidencia aprovecha el producto escrito sin afirmar que lo reconoció",async()=>{
  const id="shop:photo-"+"a".repeat(64)+":0";
  const input: MediaContext={...ctx,channel:"WEB",messageId:id,message:"Foto de producto",caption:"Foto de producto",
    source:{id,media:{kind:"image",id}},priorQuestion:"Lentes de VR",pending:["Lentes de VR"]};
  const out=await prepareMediaDraft(input,defaults,deps,{...services,identify:async()=>{ throw Error("No disponible"); }});
  assert.equal(out.status,200);
  assert.match(out.text,/realidad virtual/);
  assert.equal(out.evidence.products.length,0);
});

test("a general voice request can compare models without treating an ambiguous photo as an identification", async () => {
  const second = { ...card, id: "2", code: "N1435", name: "Máquina de hielo compacta",
    telegramImageUrl: "/api/telegram/product-image/N1435" };
  const output = await prepareMediaDraft(ctx, defaults, {
    findFacts: async () => ({ text: "Dos modelos", products: [card, second] }), compose: noCall,
  }, { ...services, transcribe: async () => "Qué máquinas de hielo tienen" });
  assert.equal(output.status, 200);
  assert.equal(output.evidence.medium, "audio");
  assert.equal(output.evidence.comparison, true);
  assert.deepEqual(output.evidence.products.map(p => p.photo), [card.telegramImageUrl, second.telegramImageUrl]);
});

test("previous versions of the settings receive separate switches for voice, vision and the proposed photo", () => {
  const legacy = JSON.parse(JSON.stringify(defaults));
  delete legacy.images;
  delete legacy.voice;
  delete legacy.matchPhoto;
  assert.deepEqual(policySchema.parse(legacy), defaults);
});

test("spoken SKU digits normalize without silently swapping similar letters or numbers", () => {
  assert.match(normalizeDictation("código ene uno cuatro tres cuatro"), /N1434/);
  assert.match(normalizeDictation("N 1 4 3 4"), /N1434/);
  assert.equal(normalizeDictation("EN1434"), "EN1434");
  assert.equal(normalizeDictation("de 12 a 20"), "de 12 a 20");
});

test("a caption or a short consecutive price question keeps the previous photo scoped and private", () => {
  const turns = messengerTurns([{ ...message, text: "Precio?", id: "43" },
    { ...message, text: "Esta", attachments: [{ id: "f", name: "demo.jpg", url: null }] }]);
  assert.equal(selectMedia(turns[0], turns.slice(1), defaults, "MESSENGER")?.media.id, "f");
  assert.equal(selectMedia(turns[0], turns.slice(1), { ...defaults, history: 0 }, "MESSENGER"), undefined);
  assert.equal(selectMedia(turns[0], turns.slice(1), { ...defaults, images: false }, "MESSENGER"), undefined);
  assert.equal(selectMedia(turns[0], turns.slice(1), defaults, "WEB"), undefined);
  const ask = { ...turns[0], direction: "OUTBOUND" as const, content: "¿Qué producto de la imagen te interesa? Puedes indicarme el color o la posición." };
  const answer = { ...turns[0], content: "El de la izquierda" };
  assert.equal(selectMedia(answer, [ask, turns[1]], defaults, "MESSENGER")?.media.id, "f");
  assert.equal(selectMedia(answer, [{ ...ask, content: "¿Qué color?" }, turns[1]], defaults, "MESSENGER"), undefined);
  assert.equal(selectMedia({ ...answer, content: "El rojo" }, turns.slice(1), defaults, "WHATSAPP")?.media.id, "f");
  assert.equal(selectMedia({ ...turns[0], content: "otro producto" }, turns.slice(1), defaults, "MESSENGER"), undefined);
  assert.equal(selectMedia(turns[0], [{ ...turns[1], createdAt: new Date(0) }], defaults, "MESSENGER"), undefined);
});

test("a matched photo or voice gets only current store data and a local catalog JPEG, never the incoming file", async () => {
  for (const channel of ["WHATSAPP", "MESSENGER"] as const) {
    for (const kind of ["audio", "image"] as const) {
      const result = await prepareMediaDraft({ ...ctx, channel, source: { id: "42", media: { kind, id: "f" } } }, defaults, deps, services);
      assert.equal(result.status, 200);
      assert.equal(result.evidence.medium, kind);
      assert.equal(result.evidence.recognized, true);
      assert.equal(result.evidence.products[0].stock, 7);
      assert.equal(result.evidence.products[0].photo, card.telegramImageUrl);
      assert.match(result.text, /N1434.*S\/ 359.00.*7 unidades/);
      assert.doesNotMatch(JSON.stringify(result), /media fixture|ene uno|https:/);
      const sold = quoteMatch({ ...card, stockUnits: 0 }, result.evidence, { ...defaults, matchPhoto: false });
      assert.match(sold.text, /agotado/);
      assert.equal(sold.evidence.products[0].photo, null);
      assert.equal(quoteMatch({ ...card, telegramImageUrl: "https://example.invalid" }, result.evidence, defaults).evidence.products[0].photo, null);
    }
  }
});

test("ambiguous, hidden and unreadable matches never quote an invented price, attach a file or confirm a payment", async () => {
  for (const data of [
    { ...services, identify: async () => ({ ...await services.identify(), confidence: .78 }) },
    { ...services, lookup: async () => null },
    { ...services, download: async () => { throw new Error("expired"); } },
  ]) {
    const result = await prepareMediaDraft({ ...ctx, source: { id: "42", media: { kind: "image", id: "x" } } }, defaults, deps, data);
    assert.equal(result.status, 200);
    assert.equal(result.evidence.products.length, 0);
    assert.doesNotMatch(result.text, /S\/|N1434/);
  }
  const pay = await prepareMediaDraft(ctx, defaults, deps, { ...services, transcribe: async () => "Ya pagué el modelo N1434" });
  assert.equal(pay.status, 200);
  assert.equal(pay.evidence.products.length, 0);
  assert.match(pay.text, /revisar/);
  assert.equal((await prepareMediaDraft(ctx, { ...defaults, voice: false }, deps, { ...services, download: noCall })).status, 422);
});

test("media validation limits bytes and sends only a normalized file to transcription", async () => {
  await assert.rejects(readBounded(new Response("12345"), 4));
  await assert.rejects(readBounded(new Response("x", { status: 206 })));
  await assert.rejects(cleanImage(Buffer.from("<html>")));
  await assert.rejects(transcribe(Buffer.from("<html>"), noCall, "fake"));
  assert.equal(audioKind(Buffer.from([0xff, 0xf1, ...Array(16).fill(0)])), "aac");
  const body = await transcribe(Buffer.from("OggS-test-fixture"), async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/audio/transcriptions");
    const form = options?.body as FormData;
    assert.equal(form.get("model"), "gpt-transcribe");
    assert.equal((form.get("file") as File).name, "voz.ogg");
    return Response.json({ text: "Mi correo es demo@example.com" });
  }, "mock");
  assert.equal(body, "Mi correo es [correo]");
  assert.match(await cleanImage(await readFile("catalogo-000-AU48.jpg")), /^data:image\/jpeg;base64,/);
});

test("discard a delayed match if the message was removed or the next turn belongs to an agent", async t => {
  const original = { ...mediaServices };
  t.after(() => { Object.assign(mediaServices, original); });
  Object.assign(mediaServices, services);
  const [turn] = messengerTurns([{ ...message, attachments: [{ id: "1", name: "1.jpg", url: null }] }]);
  let calls = 0;
  const result = await whatsappDraft({ channel: "MESSENGER", conversationId: "1", messageId: "42" }, {
    ...deps, enabled: async () => true, readThread: async () => ++calls === 1 ? [turn] : [{ ...turn, senderType: "AGENT" }],
  });
  assert.equal(result.status, 409);
  assert.ok(!("text" in result));
});

test("Solo la consulta breve con código exacto habilita la cotización por voz",async()=>{
  const exact=await prepareMediaDraft(ctx,defaults,deps,{...services,transcribe:async()=>"Precio del código ene uno cuatro tres cuatro"});
  assert.equal((exact.evidence as import("./astra-policy").Evidence).mediaQuote?.code,"N1434");
  const payment=await prepareMediaDraft(ctx,defaults,deps,{...services,transcribe:async()=>"Ya pagué por el código N1434"});
  assert.equal((payment.evidence as import("./astra-policy").Evidence).mediaQuote,undefined);
});

test("only an explicit current voice request can restore previously sent photos", async () => {
  for (const [transcript, expected] of [["Reenvíame la foto del N1434", "request"], ["Precio del N1434", "normal"]]) {
    const output = await prepareMediaDraft(ctx, defaults, deps, { ...services, transcribe: async () => transcript });
    assert.equal(output.status, 200);
    const ev: import("./astra-policy").Evidence = output.evidence;
    assert.equal(ev.photoIntent, expected);
  }
});
