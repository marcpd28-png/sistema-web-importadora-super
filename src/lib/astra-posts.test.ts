import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { findPublicationScene, screenViews } from "./astra-posts";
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
