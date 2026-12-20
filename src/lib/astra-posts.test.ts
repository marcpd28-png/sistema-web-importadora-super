import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { findPublicationScene, screenViews, sameRobotView, reviewedRobotScene } from "./astra-posts";
import { analyzeProductPhoto } from "./astra-visual-inquiry";
import { matchSimulatorProductImage } from "./super-bot-simulator-image-match";
import { questionFocus, verifiedDetails, imageFollowUp } from "./astra-question";
import { answerForProduct, quoteMatch } from "./astra-product-quote";
import { defaults } from "./astra-policy";
import type { ShopAssistantProductCard } from "./shop-assistant-types";
import { startTikTok, finishTikTok, setTikTokApp, tiktokStatus } from "./astra-tiktok";

async function isolate(name: string, run: (root: string) => Promise<void>) {
  const previous = process.env[name];
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "astra-posts-"));
  process.env[name] = root;
  try { await run(root); } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
    await fs.rm(root, { recursive: true, force: true });
  }
}
const frame = () => sharp(Buffer.from('<svg width="360" height="640"><rect x="54" y="170" width="153" height="242" fill="blue"/><circle cx="170" cy="160" r="100" fill="black"/></svg>'))
  .flatten({ background: "#ffffff" }).jpeg().toBuffer();

async function setup(root: string, duplicate = false) {
  const bytes = await frame();
  const [image] = await screenViews(bytes);
  const post = { key: "fb-123456", text: "video de la tienda", origin: "Facebook", cover: false, frames: [[1, image.toString("base64")]] };
  await fs.mkdir(path.join(root, post.key));
  await fs.writeFile(path.join(root, post.key, "001.jpg"), bytes);
  await fs.writeFile(path.join(root, "index.json"), JSON.stringify(duplicate ? [post, { ...post, key: "fb-654321" }] : [post]));
  return bytes;
}

test("phone screenshot retrieves a private Facebook scene, without any implied product code", () => isolate("ASTRA_POSTS_DIR", async root => {
  const bytes = await setup(root);
  const screen = await sharp(bytes).extend({ left: 0,right: 0,top: 80,bottom: 80,background: "black" }).jpeg().toBuffer();
  const found = await findPublicationScene(screen);
  assert.equal(found?.origin, "Facebook");
  assert.equal(found?.title, "video de la tienda");
  assert.match(found?.image || "", /^data:image\/jpeg/);
  let calls = 0;
  const r = await matchSimulatorProductImage("data:image/jpeg;base64," + screen.toString("base64"), {
    enabled: true, apiKey: "test",
    findCandidates: async (signals, scene) => {
      assert.equal(signals.capture, "video");
      assert.deepEqual(signals.codes, []);
      assert.equal(scene?.title, "video de la tienda");
      return [];
    },
    findVisualCandidates: async () => [],
    fetchImpl: async (_, init) => {
      calls++;
      assert.doesNotMatch(String(init?.body), /video de la tienda/);
      return Response.json({status: "completed", output_text: JSON.stringify({scene:"single", capture:"video", codes:[],searchTerms:[]})});
    },
  });
  assert.equal(calls, 1);
  assert.equal(r.status, "unmatched");
  assert.equal(r.product, undefined);
}));

test("El reproductor pequeño conserva la escena con márgenes, controles y una barra lateral", () =>
  isolate("ASTRA_POSTS_DIR", async root => {
    const bytes = await setup(root);
    const screen = await sharp({ create: { width: 680, height: 1520, channels: 3, background: "black" } })
      .composite([{ input: bytes, left: 160, top: 357 },
        { input: { create: { width: 60, height: 220, channels: 3, background: "white" } }, top: 420, left: 575 },
        { input: { create: { width: 310, height: 25, channels: 3, background: "white" } }, top: 80, left: 100 }])
      .jpeg().toBuffer();
    assert.equal((await findPublicationScene(screen))?.title, "video de la tienda");
    assert.equal(await reviewedRobotScene(screen), undefined);
    const [original] = await screenViews(bytes);
    const dim = Buffer.from(original.map(v => Math.round(v * .92)));
    assert.ok(sameRobotView(dim, original));
    assert.equal(sameRobotView(original, Buffer.from(original).reverse()), false);
    assert.equal(sameRobotView(Buffer.alloc(576), Buffer.alloc(576)), false);
    assert.equal(sameRobotView(dim, dim.subarray(1)), false);
  }));

test("Un índice regenerado con otra toma en el mismo número no identifica al robot", () =>
  isolate("ASTRA_POSTS_DIR", async root => {
    const bytes = await frame();
    const [original] = await screenViews(bytes);
    const dir = path.join(root, "fb-1728117038875206");
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, "007.jpg"), bytes);
    await fs.writeFile(path.join(root, "index.json"), JSON.stringify([{
      key: "fb-1728117038875206", origin: "Facebook", text: "EMO", cover: false, frames: [[7, original.toString("base64")]],
    }]));
    assert.equal(await reviewedRobotScene(bytes), undefined);
  }));

const observation = {
  category: "other", noun: "extensor", model: "", sku: "", scene: "single", capture: "video",
  searchTerms: ["extensor de pantalla para laptop", "dos pantallas"],
};
const extender = {
  id: "four", code: "O979", slug: "extensor", name: "Blackview extensor de pantalla DCM6",
  description: null, category: "Accesorios", brand: "Blackview", localImageUrl: "/uploads/products/extensor.jpg",
  isVisible: false, stockUnits: 0, unitPrice: 859, wholesalePrice: null, boxPrice: null,
  unitsPerBox: null, wholesaleMinQty: 3,
};
const asJpeg = (bytes: Buffer) => "data:image/jpeg;base64," + bytes.toString("base64");
const reply = (data: object) => Response.json({ status: "completed", output_text: JSON.stringify(data) });

test("Conserva la memoria impresa aunque el lector la separe del nombre del modelo", async () => {
  const result = await analyzeProductPhoto(asJpeg(await frame()), "test", {
    fetchImpl: async () => reply({ ...observation, capture: "none", noun: "consola gamer",
      model: "X2 Ultra", searchTerms: ["X2 Ultra", "consola", "128 GB", "128gb"] }),
  });
  assert.deepEqual(result?.capacities, ["128gb"]);
});

test("Una captura sin SKU usa tomas del mismo Reel y exige comparar con una ficha del catálogo", () =>
  isolate("ASTRA_POSTS_DIR", async root => {
    const bytes = await setup(root);
    const dir = path.join(root, "fb-123456");
    const extra = await sharp(bytes).negate().jpeg().toBuffer();
    const box = await sharp(bytes).grayscale().jpeg().toBuffer();
    const frames = [extra, extra, extra, bytes, extra, box];
    const keys = await Promise.all(frames.map(async (jpg, i) => {
      if (i !== 1) await fs.writeFile(path.join(dir, "00" + (i + 1) + ".jpg"), jpg);
      return [i + 1, (await screenViews(jpg))[0].toString("base64")];
    }));
    await fs.writeFile(path.join(root, "index.json"), JSON.stringify([{
      key: "fb-123456", origin: "Facebook", text: "video de la tienda", cover: false, frames: keys,
    }]));
    const screen = asJpeg(await sharp(bytes).extend({ top: 80, bottom: 80, left: 0, right: 0, background: "black" }).jpeg().toBuffer());
    const requests: string[] = [];
    const result = await analyzeProductPhoto(screen, "test", {
      fetchImpl: async (_, init) => {
        requests.push(String(init?.body));
        return reply(requests.length === 1 ? observation :
          { productId: extender.id, confidence: .97, ambiguous: false, evidence: "visual_reference" });
      },
      findVisualCandidates: async () => [],
      findCandidates: async (signals, scene) => {
        assert.deepEqual(signals.codes, []);
        assert.ok(signals.searchTerms.includes(observation.searchTerms[0]));
        assert.deepEqual(scene?.details, [asJpeg(extra), asJpeg(box)]);
        return [extender];
      },
      readCandidateImage: async url => url === extender.localImageUrl ? asJpeg(bytes) : null,
      refreshCandidate: async () => extender,
      getCurrencySymbol: async () => "S/",
    });
    assert.equal(requests.length, 2);
    assert.match(requests[0], /product_observation/);
    assert.match(requests[1], /super_bot_simulator_image_selection/);
    assert.ok(requests[1].includes(asJpeg(box)));
    assert.match(requests[1], /Referencia del catálogo/);
    assert.deepEqual(result?.reel, { id: extender.id, code: extender.code, name: extender.name });
  }));

test("Una toma o el título del video no bastan para afirmar un modelo", async () => {
  const photo = asJpeg(await frame());
  for (const scenario of ["ordinary", "several", "unrelated", "missing", "ambiguous", "low", "invented-code"]) {
    let requests = 0, lookups = 0;
    const single = !["ordinary", "several", "unrelated"].includes(scenario);
    const result = await analyzeProductPhoto(photo, "test", {
      fetchImpl: async () => reply(++requests === 1 ? {
        ...observation, capture: scenario === "ordinary" ? "none" : "video",
        scene: ["several", "unrelated"].includes(scenario) ? scenario : "single",
      } : {
        productId: extender.id, confidence: scenario === "low" ? .89 : .99,
        ambiguous: scenario === "ambiguous", evidence: scenario === "invented-code" ? "visible_code" : "visual_reference",
      }),
      findScene: async () => {
        lookups++;
        return { origin: "Facebook", title: "O979", cover: false, image: photo };
      },
      findVisualCandidates: async () => [],
      findCandidates: async () => [extender],
      readCandidateImage: async () => scenario === "missing" ? null : photo,
      refreshCandidate: async () => extender,
      getCurrencySymbol: async () => "S/",
    });
    assert.equal(lookups, single ? 1 : 0);
    // A plain photo without a code now gets a catalog comparison, but it
    // never loads frames from a post or quotes a hidden item by resemblance.
    assert.equal(requests, single || scenario === "ordinary" ? 2 : 1);
    assert.equal(result?.comparison, undefined);
    assert.equal(result?.reel, single || scenario === "several" ? null : undefined);
  }
});

test("Una comparación visual exige una referencia de la misma familia, vigente y sin ambigüedad", async () => {
  const photo = asJpeg(await frame());
  const available = { ...extender, isVisible: true, stockUnits: 5 };
  for (const mode of ["ok", "low", "family", "ambiguous", "changed", "no-reference", "printed"]) {
    let count = 0;
    const result = await analyzeProductPhoto(photo, "test", {
      fetchImpl: async () => reply(++count === 1 ? {
        ...observation, capture: "none", noun: mode === "family" ? "cargador" : "extensor",
        sku: mode === "printed" ? "O979" : "",
      } : {
        productId: available.id, confidence: mode === "low" ? .95 : .99,
        ambiguous: mode === "ambiguous", evidence: "visual_reference",
      }),
      findScene: async () => assert.fail("La foto no es un video"),
      findVisualCandidates: async () => [],
      findCandidates: async () => [available],
      readCandidateImage: async () => mode === "no-reference" ? null : photo,
      refreshCandidate: async () => mode === "changed" ? { ...available, code: "O980" } : available,
      getCurrencySymbol: async () => "S/",
    });
    assert.equal(result?.comparison?.code, mode === "ok" ? "O979" : undefined, mode);
    assert.equal(result?.reel, undefined);
    assert.equal(count, mode === "printed" ? 1 : 2);
  }
});

test("similar scenes from different posts, absent photos and obsolete indexes provide no clue", async () => {
  await isolate("ASTRA_POSTS_DIR", async dir => assert.equal(await findPublicationScene(await setup(dir,true)), undefined));
  await isolate("ASTRA_POSTS_DIR", async dir => {
    const jpg = await setup(dir);
    await fs.unlink(path.join(dir,"fb-123456","001.jpg"));
    assert.equal(await findPublicationScene(jpg), undefined);
  });
  await isolate("ASTRA_POSTS_DIR", async dir => {
    const jpg = await setup(dir);
    await fs.utimes(path.join(dir,"index.json"),new Date(1),new Date(1));
    assert.equal(await findPublicationScene(jpg), undefined);
  });
});

const card = { name:"Colchón inflable N299", id:"p", code:"N299", unitPrice:"S/ 65.00", unitPriceValue:65,
  wholesaleMinQty:3, wholesalePrice:"S/ 55.00", wholesalePriceValue:55, stockUnits:18,
  technicalSpecs:"Material PVC\nCarga máxima 150 kg\nAntes S/ 28.00\nhttps://example.invalid",
  telegramImageUrl:"/api/telegram/product-image/N299" } as ShopAssistantProductCard;
const evidence = { reason:"Ficha", writer:"Ficha", history:0, products:[] };
const priceTest = (message: string) => answerForProduct(card,evidence,defaults,{message,recentMessages:[]},
  {findFacts:async()=>assert.fail(),compose:async()=>assert.fail()});

test("quantity, wholesale minimum and live stock are recomputed when displaying a saved suggestion", async () => {
  const result = await priceTest("¿Por cuánto me salen 6 unidades?");
  assert.match(result.text,/6 unidades a S\/ 55.00 c\/u. Total S\/ 330.00/);
  assert.equal(result.evidence.products[0].photo,card.telegramImageUrl);
  const revised = quoteMatch({...card,stockUnits:2},result.evidence,defaults);
  assert.match(revised.text,/No hay 6/);
  assert.doesNotMatch(revised.text,/330|55.00/);
  assert.match((await priceTest("precio por 1 docena")).text,/660.00/);
  assert.doesNotMatch((await priceTest("precio por 3 o 6 unidades")).text,/Total/);
  assert.match((await priceTest("¿Hay stock?")).text,/Quedan 18/);
  assert.equal(imageFollowUp("¿Cuánto soporta?"),true);
  assert.equal(imageFollowUp("Ya pagué 3 unidades"),false);
});

test("a technical question may only select a verified line and cannot preserve removed specifications", async () => {
  assert.deepEqual(verifiedDetails(card), ["Material PVC","Carga máxima 150 kg"]);
  const focus = await questionFocus(card,"¿Cuánto peso soporta?",[],async (_,init) => {
    assert.equal(JSON.parse(String(init?.body)).store,false);
    return Response.json({ status: "completed", output_text: JSON.stringify({index:1,supported:true}) });
  });
  assert.equal(focus?.topic,"spec");
  const original = quoteMatch(card,{...evidence,focus},defaults);
  assert.match(original.text,/150 kg/);
  assert.doesNotMatch(original.text,/PVC|28.00/);
  const changed = quoteMatch({...card,technicalSpecs:"Carga máxima 100 kg"},original.evidence,defaults);
  assert.match(changed.text,/confirmar/);
  assert.doesNotMatch(changed.text,/150 kg/);
  const unknown = await questionFocus(card,"¿Es compatible con Android?",[],async () =>
    Response.json({status:"completed", output_text:JSON.stringify({index:70,supported:true})}));
  assert.equal(unknown?.detail,undefined);
});

test("store shipping rules override media templates without changing the photo", async () => {
  const r = await answerForProduct(card,evidence,{...defaults, shipping:"Envíos a todo el Perú."},
    {message:"¿Hacen envíos a Cusco?",recentMessages:[]},{findFacts:async()=>({text:"A confirmar."}),compose:async()=>assert.fail()});
  assert.match(r.text,/Envíos a todo el Perú/);
  assert.equal(r.evidence.products[0].photo,card.telegramImageUrl);
});

test("two approved TikTok accounts are distinct, owner bound, single use and read only", () => isolate("ASTRA_VIDEO_AUTH_DIR",async () => {
  await setTikTokApp({client_key:"mock-key",client_secret:"test-secret"});
  await assert.rejects(setTikTokApp({client_key:"changed-key",client_secret:"test-secret"}));
  const first = await startTikTok("owner","tt1");
  const params = new URL(first.url).searchParams;
  const state = params.get("state")!;
  assert.equal(params.get("scope"),"video.list");
  assert.ok(!first.url.includes("test-secret"));
  const http = (id: string):typeof fetch => async () => Response.json({access_token:"mock-token",open_id:id,refresh_token:"mock-refresh",expires_in:120,scope:"video.list"});
  assert.equal(await finishTikTok("other",state,first.proof,"code",http("one")),false);
  assert.equal(await finishTikTok("owner",state,"invalid","code",http("one")),false);
  assert.equal(await finishTikTok("owner",state,first.proof,"code",http("one")),true);
  assert.equal(await finishTikTok("owner",state,first.proof,"code",http("one")),false);
  for (const id of ["one","two"]) {
    const next=await startTikTok("owner","tt2");
    assert.equal(await finishTikTok("owner",new URL(next.url).searchParams.get("state")!,next.proof,"test",http(id)),id==="two");
  }
  const status=await tiktokStatus();
  assert.ok(status.tt1 && status.tt2);
  assert.doesNotMatch(JSON.stringify(status),/mock-token|mock-refresh|test-secret/);
}));
