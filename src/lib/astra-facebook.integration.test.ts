import test from "node:test";
import assert from "node:assert/strict";
import { prisma } from "./prisma";
import { controlView, manualTakeover, readControl, resumeThread, setAutomation } from "./astra-facebook-control";
import { facebookCycle, previewFacebook } from "./astra-facebook-worker";

// Only use a dedicated, disposable local Prisma schema and intercept every HTTP request.
const url = process.env.DATABASE_URL ?? "";
const local = /^postgresql:\/\/fbtest@127\.0\.0\.1:\d+\/postgres\?schema=fbtest$/.test(url);
test("Ciclo completo de Facebook con PostgreSQL local y proveedor simulado", {skip: !local}, async t => {
  process.env.FACEBOOK_COMMENTS_SERVICE_TOKEN = "simulado";
  process.env.SOCIAL_INBOX_API_TOKEN = "simulado";
  process.env.SOCIAL_INBOX_INTERNAL_API_URL = "http://127.0.0.1:19001";
  process.env.PRODUCT_AD_REFERENCES_DIR = "test-fixtures/empty";
  process.env.FACEBOOK_COMMENTS_ENABLED = "true";
  const log = new Array<{ text: string; isPrivateReply: boolean; replyToMessageId: string }>();
  const unexpected: string[] = [];
  let comment = 100, stamp = new Date().toISOString(), bot = true, assigned = false, archived = false;
  let post = "Código: F101", text = "¿Precio?", ready = true, fail = false, type = "comment", outgoing = false;
  let beforePrepare: (() => Promise<unknown>) | undefined;
  let reads = 0, changes = false;
  const thread = () => ({ id: String(comment), postId: "42_77", botEnabled: bot, archivedAt: archived ? stamp : null,
    contactInboxId: "123", inboxId: "987", lastActivityAt: stamp });
  const send = (data: unknown) => Response.json(data);
  t.mock.method(globalThis, "fetch", async (path: string, options: RequestInit) => {
    const u = new URL(path);
    const prefix = "/v1/conversations/" + comment;
    const msg = { id: String(comment + 1000), contactInboxId: "123", type, messageType: "incoming", text,
      createdAt: stamp, sourceId: "77_" + comment, deletedAt: null };
    if (options.method === "POST") {
      if (prefix + "/messages" !== u.pathname) { unexpected.push(u.pathname); throw Error("forbidden"); }
      log.push(JSON.parse(String(options.body)));
      if (fail) throw Error("simulated timeout");
      return send({ ...msg, id: "99009", messageType: "outgoing" });
    }
    if (u.pathname === "/status") return send({ ready, pageId: "42" });
    if (u.pathname === "/threads") return send({ data: [thread()], nextPage: null });
    if (u.pathname === "/threads/" + comment) return send(thread());
    if (u.pathname === prefix) return send({ data: { ...thread(), assignedUserId: assigned ? "4" : null,
      contactInboxes: [{ id: "123", inboxId: "987", channel: "messenger" }] } });
    if (u.pathname === prefix + "/messages") {
      reads++;
      return send({ data: [changes && reads > 1 ? { ...msg, text: "queja" } : msg,
        ...(outgoing ? [{ ...msg, id: "100000", messageType: "outgoing" }] : [])], nextCursor: null });
    }
    if (u.pathname === "/threads/" + comment + "/post") return send({ id: thread().postId, text: post, url: null });
    if (u.pathname === "/threads/" + comment + "/prepare") {
      await beforePrepare?.();
      return send({ ...thread(), replyToMessageCreatedAt: stamp, replyToMessageId: msg.id });
    }
    unexpected.push(u.pathname);
    throw Error("unexpected request");
  });
  const reset = async () => {
    await prisma.facebookAstraDecision.deleteMany();
    await prisma.facebookAstraControl.deleteMany();
    await prisma.product.deleteMany({ where: { code: "F101" } });
  };
  assert.equal(await prisma.facebookAstraControl.count(), 0, "Use an empty fbtest schema");
  assert.equal(await prisma.facebookAstraDecision.count(), 0);
  assert.equal(await prisma.product.count(), 0);
  t.after(async () => { await reset(); await prisma.$disconnect(); });
  await prisma.product.create({ data: { name: "Ventilador de prueba", code: "F101", slug: "prueba-f101", unitPrice: 35,
    wholesalePrice: 29, stockUnits: 10, syncEnabled: true, lastSyncedAt: new Date(), imageUrl: "/foto-prueba.jpg" } });
  const fresh = async () => {
    await new Promise(resolve => setTimeout(resolve, 5));
    comment++;
    stamp = new Date().toISOString();
    reads = 0;
  };
  await facebookCycle();
  assert.equal(controlView(await readControl()).enabled, false);
  assert.match((await previewFacebook(String(comment))).reply, /35\.00.*29\.00/);
  assert.equal(await prisma.facebookAstraDecision.count(), 0);
  ready = false;
  await assert.rejects(setAutomation(true, 0, "admin"));
  ready = true;
  await setAutomation(true, 0, "admin");
  await facebookCycle(); // historical comment
  assert.equal(log.length, 0);
  await fresh();
  await Promise.all([facebookCycle(), facebookCycle()]);
  await facebookCycle();
  assert.equal(log.length, 1);
  assert.equal(log[0].isPrivateReply, false);
  assert.equal(log[0].replyToMessageId, String(comment + 1000));
  assert.match(log[0].text, /35\.00.*29\.00/);
  await assert.rejects(manualTakeover(String(comment), String(comment + 1000)));
  await fresh();
  await manualTakeover(String(comment));
  await resumeThread(String(comment));
  await facebookCycle();
  assert.equal(log.length, 1);
  for (const scenario of ["assigned","archived","paused","edited","private","answered","sensitive","ambiguous","manual","resolved","price"]) {
    await fresh();
    assigned = scenario === "assigned";
    archived = scenario === "archived";
    bot = scenario !== "paused";
    type = scenario === "private" ? "text" : "comment";
    changes = scenario === "edited";
    outgoing = scenario === "answered";
    text = scenario === "sensitive" ? "reclamo" : "precio";
    post = scenario === "ambiguous" ? "Código F101 y B200" : "Código F101";
    beforePrepare = scenario === "manual" ? () => manualTakeover(String(comment), String(comment + 1000)) : undefined;
    if (scenario === "resolved") beforePrepare = () => manualTakeover(String(comment));
    if (scenario === "price") beforePrepare = () => prisma.product.update({ where: { code: "F101" }, data: { unitPrice: 44 } });
    await facebookCycle();
    assert.equal(log.length, 1, scenario);
  }
  await fresh();
  beforePrepare = () => setAutomation(false, 1, "admin");
  await facebookCycle();
  assert.equal(log.length, 1);
  assert.equal((await readControl())?.enabledAt, null);
  beforePrepare = undefined;
  await fresh();
  await facebookCycle();
  await assert.rejects(setAutomation(true, 1, "stale-tab"));
  await setAutomation(true, 2, "admin");
  await facebookCycle();
  assert.equal(log.length, 1);
  await fresh();
  fail = true;
  await facebookCycle();
  await facebookCycle();
  assert.equal(log.length, 2);
  assert.equal((await readControl())?.lastError, true);
  assert.equal(await prisma.facebookAstraDecision.count({where:{outcome:"uncertain"}}), 1);
  await setAutomation(false, 3, "admin");
  assert.deepEqual(unexpected, []);
});
