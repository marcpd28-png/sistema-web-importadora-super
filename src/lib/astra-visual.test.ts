import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import sharp from "sharp";
import { tiktokSources } from "./astra-video-sources";
import { adReferencesForCodes, addVisualReference, detachVisualReference, listVisualReferences, rankedAdReferences,
  readAdReferenceImage, visualOrigin } from "./product-ad-references";
import { matchSimulatorProductImage, screenshotHashes } from "./super-bot-simulator-image-match";
import { createVisualImageHash, visualImageHashDistance } from "./product-visual-image-index";
import { hasOwnViews } from "./product-ad-references";
import { analyzeProductPhoto } from "./astra-visual-inquiry";
import { ambiguousView, compareApprovedViews, viewsStillActive } from "./astra-product-views";
import { defaults } from "./astra-policy";
import { mapAssistantProduct } from "./shop-assistant";
import { catalogPhotoUrls } from "./telegram-product-image";
import { galleryIntro } from "./web-catalog";

async function isolate(run: (root: string) => Promise<void>) {
  const previous = process.env.PRODUCT_AD_REFERENCES_DIR;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "astra-visual-"));
  process.env.PRODUCT_AD_REFERENCES_DIR = root;
  try { await run(root); } finally {
    if (previous === undefined) delete process.env.PRODUCT_AD_REFERENCES_DIR;
    else process.env.PRODUCT_AD_REFERENCES_DIR = previous;
    await fs.rm(root, { recursive: true, force: true });
  }
}

const frame = () => sharp(Buffer.from('<svg width="360" height="640"><rect x="54" y="170" width="153" height="242" fill="blue"/><circle cx="170" cy="160" r="100" fill="black"/></svg>'))
  .flatten({ background: "#ffffff" }).jpeg().toBuffer();
const item = { id: "sku-1", code: "O123" };

test("Vistas propias, fondo distinto, verificación de referencia y revocación sin proveedor real",async()=>isolate(async()=>{
  const product={...item,name:"Cámara EZVIZ H9C 3K doble lente",slug:"test",category:"Cámaras de seguridad",
    brand:"EZVIZ",description:null,externalCode:null,imageUrl:null,localImageUrl:"/uploads/products/ezviz.jpg",
    unitPrice:269,stockUnits:4,wholesalePrice:null,wholesaleMinQty:3,boxPrice:null,unitsPerBox:null,isVisible:true};
  const policy={...defaults,multipleViews:true};
  const front=await frame();
  const side=await sharp(front).flop().rotate(25,{background:"white"}).jpeg().toBuffer();
  const customer=await sharp(side).extend({top:70,bottom:70,left:80,right:80,background:"navy"}).jpeg().toBuffer();
  await addVisualReference(front,item,"Foto propia",[]);
  await addVisualReference(side,item,"Facebook",[]);
  assert.equal(await hasOwnViews(),false);
  await addVisualReference(side,item,"Foto propia",[]);
  assert.equal(await hasOwnViews(),true);
  let calls=0, cropCount=0, second="";
  const obs=await analyzeProductPhoto("data:image/jpeg;base64,"+customer.toString("base64"),"test",{
    multipleViews:true,findCandidates:async()=>[product],readCandidateImage:async()=>null,
    findVisualCandidates:async(_,crops)=>{cropCount=crops.length;return [];},
    refreshCandidate:async()=>product,getCurrencySymbol:async()=>"S/",
    fetchImpl:async(_,init)=>{
      if(++calls===2)second=String(init?.body);
      return Response.json({status:"completed",output_text:JSON.stringify(calls===1?
        {scene:"single",capture:"none",category:"other",model:"",sku:"",noun:"cámara",searchTerms:["doble lente"]}:
        {productId:product.id,confidence:.99,ambiguous:false,evidence:"visual_reference"})});
    },
  });
  assert.equal(calls,2);
  assert.ok(cropCount>=2);
  assert.equal(second.match(/fotograma revisado/g)?.length,2);
  assert.ok(obs?.approvedViews && obs.approvedViews.length===2);
  const card={...mapAssistantProduct(product,"S/"),catalogPhotos:catalogPhotoUrls(product.code,product)};
  const io={identities:async()=>[product],currentOptions:async()=>[card]};
  assert.equal(await compareApprovedViews(obs,defaults,"image",io),undefined);
  const match=await compareApprovedViews(obs,policy,"image",io);
  assert.equal(match?.evidence.mediaQuote?.code,item.code);
  assert.equal(galleryIntro("foto de producto",match!.text,[item.code]),true);
  const sibling={...product,id:"other",name:"EZVIZ H9C 2K",code:"O810",isVisible:false,stockUnits:0};
  const risky=await compareApprovedViews(obs,policy,"image",{...io,identities:async()=>[product,sibling]});
  assert.match(risky!.text,/versión/);
  assert.equal(risky!.evidence.products.length,0);
  assert.equal(ambiguousView(product,[{id:"charger",name:"Cargador Xiaomi Super SI",code:"O220"}]),false);
  const view=obs.approvedViews[0];
  await detachVisualReference(view.file,view.reviewedAt);
  assert.equal(await viewsStillActive(card,obs.approvedViews,policy,[product]),false);
  assert.equal((await compareApprovedViews(obs,policy,"image",io))?.evidence.products.length,0);
}));

test("a reviewed frame survives a vertical screenshot with application bars, without saving the screenshot", async () => isolate(async () => {
  const bytes = await frame();
  await addVisualReference(bytes, item, "TikTok", ["vista lateral"]);
  const screen = await sharp(bytes).extend({ top: 80, bottom: 80, left: 0, right: 0, background: "black" }).jpeg().toBuffer();
  const [hash] = await screenshotHashes(screen);
  const [ref] = await rankedAdReferences(hash);
  assert.equal(ref.productId, item.id);
  assert.equal(visualOrigin(ref), "TikTok");
  assert.ok(visualImageHashDistance(hash, ref.hash) < visualImageHashDistance(await createVisualImageHash(screen), ref.hash));
  assert.match((await readAdReferenceImage(ref.file, 230))!, /^data:image\/jpeg/);
  assert.equal((await listVisualReferences()).length, 1);
  assert.deepEqual(await screenshotHashes(await sharp(bytes).resize(260, 190).png().toBuffer()), []);
}));

test("same image cannot be assigned to two codes, removals are version checked, and bad images fail closed", async () => isolate(async () => {
  const jpg = await frame();
  await addVisualReference(jpg, item, "Facebook", []);
  await addVisualReference(jpg, item, "Facebook", ["modelo"]);
  await assert.rejects(addVisualReference(jpg, { code: "O120", id: "second" }, "Foto propia", []));
  const all = await listVisualReferences();
  assert.equal(all.length, 1);
  await assert.rejects(detachVisualReference(all[0].file, "old"));
  await assert.rejects(addVisualReference(Buffer.from("video"), item, "TikTok", []));
  await detachVisualReference(all[0].file, all[0].reviewedAt);
  assert.equal((await listVisualReferences()).length, 0);
}));

test("reviewed additions preserve legacy frames, refuse broken manifests and respect the write lock", async () => isolate(async root => {
  const file = path.join(root, "manifest.json");
  const jpg = await frame();
  await fs.writeFile(file, "invalid");
  await assert.rejects(addVisualReference(jpg, item, "TikTok", []));
  assert.equal(await fs.readFile(file, "utf8"), "invalid");
  const original = { file: "old.jpg", hash: "01".repeat(8), reviewedAt: "date", code: "X9", sourceUrl: "https://www.facebook.com/reel/demo/" };
  await fs.writeFile(file, JSON.stringify({ version: 1, references: [original] }));
  await fs.writeFile(path.join(root, ".owner-write"), "locked");
  await assert.rejects(addVisualReference(jpg, item, "TikTok", []));
  await fs.unlink(path.join(root, ".owner-write"));
  await addVisualReference(jpg, item, "TikTok", []);
  assert.deepEqual((await listVisualReferences())[0], original);
}));

test("the two TikTok labels only enable scene lookup on video screenshots, never on a regular photo", async () => isolate(async () => {
  const bytes = await frame();
  const photo = "data:image/jpeg;base64," + bytes.toString("base64");
  const product = { ...item, slug: "camara", name: "Cámara", description: null, imageUrl: null, brand: null, category: null,
    unitPrice: 79, stockUnits: 3, wholesalePrice: null, wholesaleMinQty: 3, boxPrice: null, unitsPerBox: null, isVisible: true };
  const hash = await createVisualImageHash(bytes);
  for (const label of tiktokSources) {
    await addVisualReference(bytes, item, label, ["modelo de video"]);
    const [ref] = await adReferencesForCodes([item.code], true);
    assert.equal(visualOrigin(ref), label);
    assert.deepEqual(await adReferencesForCodes([item.code], false), []);
    assert.deepEqual(await rankedAdReferences(hash, 10, false), []);
    for (const capture of ["none", label]) {
      const isVideo = capture === label;
      const requests: string[] = [];
      let lookups = 0;
      const flags: boolean[] = [];
      const r = await matchSimulatorProductImage(photo, {
        enabled: true, apiKey: "test", context: { message: "Lo vi en TikTok" },
        findCandidates: async () => [product],
        findScene: async () => {
          lookups++;
          return { origin: "Facebook", title: "pista de una escena", cover: false, image: photo };
        },
        findVisualCandidates: async (_, __, includeVideo) => {
          flags.push(includeVideo);
          return [{ candidate: { ...product, recognitionReferences: [ref.file] }, distance: 0 }];
        },
        readCandidateImage: async () => null, refreshCandidate: async () => product, getCurrencySymbol: async () => "S/",
        fetchImpl: async (_, init) => {
          requests.push(String(init?.body));
          return Response.json({ status: "completed", output_text: JSON.stringify(requests.length === 1
            ? { scene: "single", capture, codes: [], searchTerms: ["cámara"] }
            : { productId: item.id, confidence: .97, ambiguous: false, evidence: "visual_reference" }) });
        },
      });
      assert.equal(lookups, Number(isVideo));
      assert.deepEqual(flags, [isVideo]);
      assert.equal(requests.length, 2);
      assert.equal(requests[0].includes("pista de una escena"), false);
      assert.equal(requests[1].includes("pista de una escena"), isVideo);
      assert.equal(requests[1].includes("fotograma revisado"), isVideo);
      assert.equal(r.capture, isVideo ? label : undefined);
      assert.equal(r.status, isVideo ? "matched" : "unmatched");
      assert.equal(r.product?.stockUnits, isVideo ? 3 : undefined);
    }
  }
  await addVisualReference(bytes, item, "Foto propia", []);
  assert.equal((await rankedAdReferences(hash, 10, false)).length, 1);
  assert.equal((await adReferencesForCodes([item.code], false)).length, 1);
}));

test("several products or unrelated receipts never yield the first matching product", async () => {
  for (const scene of ["several", "unrelated"]) {
    const bytes = await frame();
    let calls = 0;
    let scenes = 0;
    const result = await matchSimulatorProductImage("data:image/jpeg;base64," + bytes.toString("base64"), {
      findScene: async () => { scenes++; return undefined; },
      apiKey: "test", enabled: true, findVisualCandidates: async () => [],
      fetchImpl: async () => {
        calls++;
        return Response.json({ status: "completed", output_text: JSON.stringify({ codes: ["O123"], searchTerms: [], scene, capture: "video" }) });
      },
    });
    assert.equal(result.status, "unmatched");
    assert.equal(result.reason, scene === "several" ? "multiple_objects" : "no_candidates");
    assert.equal(calls, 1);
    assert.equal(scenes, 0);
  }
});
