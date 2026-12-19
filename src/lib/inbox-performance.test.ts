import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { historyPageResponse } from "./history-page-response";
import { historyWindow, HISTORY_WINDOW_SIZE } from "./history-window";
import { inboxPreviewResponse } from "./inbox-preview-response";
import { createInboxEventPump } from "./inbox-realtime-client";
import { createHistoryIntent } from "./history-intent";
import { createPreparedHistories } from "./prepared-histories";
import { createAdvisorHistory, likelyChats, restoreAdvisorPage } from "./advisor-history-client";
import { createAdvisorVersions } from "./advisor-history-versions";
import { notifyTransfer, watchTransfers } from "./advisor-transfer-events";

test("a recent version only validates for the same tab, conversation and queue revision", t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const table = createAdvisorVersions();
  const initial = table.encode("A:1", null, "44", { data: [], botEnabled: true, nextCursor: null });
  assert.ok(initial);
  assert.ok(table.unchanged("A:1", initial.version, "44"));
  for (const id of ["B:1", "A:2"]) assert.ok(!table.unchanged(id, initial.version, "44"));
  assert.ok(!table.unchanged("A:1", initial.version, "45"));
  t.mock.timers.tick(20000);
  assert.ok(!table.unchanged("A:1", initial.version, "44"));
});

test("delta preserves order, notices edits, receipts, removal and new messages without resending old bodies", () => {
  const table = createAdvisorVersions();
  const row = (id: string) => ({ id, text: "texto " + id, createdAt: "2026-12-19T15:00:00Z",
    messageType: "outgoing", contactInboxId: "7", deletedAt: null, sendError: null });
  const first = { data: ["1","2","3","4"].map(row), botEnabled: false, nextCursor: null };
  const original = table.encode("A:1", null, "1", first);
  assert.ok(original);
  assert.equal(table.encode("A:1", original.version, "1", first), null);
  const next = { ...first, data: [row("1"), { ...row("2"), receipt: "read" as const },
    { ...row("3"), text: "corregido" }, row("5")] };
  const delta = table.encode("A:1", original.version, "2", next);
  assert.ok(delta);
  assert.deepEqual(delta.data.map(m => m.id), ["2", "3", "5"]);
  assert.deepEqual(restoreAdvisorPage(delta, original).data, next.data);
  assert.throws(() => restoreAdvisorPage(delta));
  const full = table.encode("B:1", delta.version, "2", next);
  assert.deepEqual(full?.data, next.data);
});

test("background reads are bounded and rechecked on intent, transfer drops the stored version", async t => {
  const candidates = ["1","2","3","4","5"].map(id => ({id, needsReply: id === "5"}));
  assert.deepEqual(likelyChats(candidates), ["1","5"]);
  assert.deepEqual(likelyChats(candidates, "2"), ["3","5"]);
  const headers: Headers[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, req: RequestInit) => {
    const h = new Headers(req.headers);
    headers.push(h);
    if (h.get("X-Inbox-Validate")) return new Response(null, { status: 204 });
    return Response.json({ data: [], version: "current", nextCursor: null, botEnabled: false });
  });
  const pages = createAdvisorHistory("/test", "tab-a");
  const pending = pages.idle("1");
  assert.equal(pages.idle("2"), undefined);
  await pending;
  assert.equal(pages.idle("1"), undefined);
  await pages.read("1", "intent", "a");
  await pages.read("1", "open", "a");
  assert.equal(headers.length, 2);
  assert.equal(headers[1].get("X-Inbox-Validate"), "1");
  assert.equal(headers[1].get("X-Inbox-Scope"), "tab-a");
  pages.invalidate(["1"]);
  await pages.read("1", "refresh");
  assert.equal(headers[2].get("X-Inbox-Known"), "current");
  assert.equal(headers[2].has("X-Inbox-Validate"), false);
  pages.remove("1");
  await pages.read("1", "open");
  assert.equal(headers[3].has("X-Inbox-Known"), false);
  pages.clear();
});

test("transfer only tells the previous advisor which chats to remove", () => {
  const received: string[][] = [];
  const stop = ["A","B","C","D"].map(id => watchTransfers(id, ids => received.push([id, ...ids])));
  try { notifyTransfer("A", "C", ["1", "2"]); } finally { stop.forEach(close => close()); }
  notifyTransfer("A", "C", ["3"]);
  assert.deepEqual(received, [["A", "1", "2"], ["C"]]);
});

test("skip pointer sweeps, coalesce hover and press, and invalidate a chat before the click", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const intent = createHistoryIntent();
  const calls: string[] = [];
  const start = (_id: string, token: string) => calls.push(token);
  for (const id of ["1", "2", "3"]) {
    intent.schedule(id, 85, start);
    t.mock.timers.tick(40);
    intent.cancel(id);
  }
  t.mock.timers.tick(100);
  assert.equal(calls.length, 0);
  intent.schedule("4", 85, start);
  t.mock.timers.tick(100);
  intent.schedule("4", 0, start);
  intent.invalidate({ ids: ["5"], all: false });
  assert.equal(calls.length, 1);
  assert.equal(intent.consume("4").intent, calls[0]);
  assert.equal(intent.consume("4").intent, undefined);
  intent.schedule("5", 0, start);
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1000);
  intent.schedule("6", 0, start);
  intent.invalidate({ ids: ["6"], all: false });
  assert.deepEqual(intent.consume("6"), { intent: undefined, fresh: true });
  t.mock.timers.tick(1000);
  intent.schedule("7", 0, start);
  t.mock.timers.tick(1600);
  assert.equal(intent.consume("7").intent, undefined);
});

test("four simultaneous first pages are isolated, revision-bound, short-lived and single-use", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const pages = createPreparedHistories<number>();
  const sessions = ["A", "B", "C", "D"];
  sessions.forEach((s, i) => pages.prepare(s, "chat-v1", Promise.resolve(i)));
  assert.equal(pages.take("E", "chat-v1"), undefined);
  assert.equal(pages.take("A", "chat-v2"), undefined);
  assert.deepEqual(await Promise.all(sessions.map(s => pages.take(s, "chat-v1"))), [0, 1, 2, 3]);
  assert.equal(pages.take("A", "chat-v1"), undefined);
  pages.prepare("A", "old", Promise.resolve(1));
  t.mock.timers.tick(500);
  pages.prepare("A", "new", Promise.resolve(2));
  assert.equal(pages.take("A", "old"), undefined);
  t.mock.timers.tick(1550);
  assert.equal(pages.take("A", "new"), undefined);
  pages.prepare("A", "retry", Promise.reject(new Error("fixture")));
  await Promise.resolve();
  assert.equal(pages.take("A", "retry"), undefined);
});

test("idle polls skip the count and response body, but a receipt, edit or new row invalidates the page", async () => {
  let counts = 0;
  const count = async () => { counts++; return 2040; };
  const item = { id: "row1", status: "sent", content: "Gracias" };
  const page = { items: [item], hasMore: true };
  const initial = await historyPageResponse(page, count, null);
  assert.equal((await initial.json()).total, 2040);
  const token = initial.headers.get("X-History-Version");
  assert.ok(token);
  const idle = await Promise.all(Array.from({ length: 50 }, () => historyPageResponse(page, count, token)));
  assert.ok(idle.every(r => r.status === 204 && r.body === null));
  assert.equal(counts, 1);
  for (const changed of [{ status: "read" }, { content: "De acuerdo" }, { id: "row2" }]) {
    const updated: Response = await historyPageResponse({ ...page, items: [{ ...item, ...changed }] }, count, token);
    assert.equal(updated.status, 200);
    assert.notEqual(updated.headers.get("X-History-Version"), token);
  }
});

test("sliding back and forth through variable page sizes never skips an item", () => {
  for (const count of [0, 1, 119, 120, 121, 2017, 10000]) {
    const rows = Array.from({ length: count }, (_, id) => ({ id: String(id) }));
    let range = historyWindow(rows, null);
    assert.equal(range.end, count);
    const visited = new Set<string>();
    while (true) {
      assert.ok(range.end - range.start <= HISTORY_WINDOW_SIZE);
      for (const row of rows.slice(range.start, range.end)) visited.add(row.id);
      if (!range.start) break;
      const next = historyWindow(rows, rows[range.start].id);
      assert.ok(next.start < range.start && next.end > range.start);
      range = next;
    }
    assert.equal(visited.size, count);
    while (range.end < count) {
      const next = historyWindow(rows, rows[range.end - 1].id);
      assert.ok(next.end > range.end && next.start < range.end);
      range = next;
    }
    assert.deepEqual(historyWindow(rows, "gone"), range);
  }
});

test("preview bytes and 304 responses both require current access, including a transfer mid-download", async () => {
  const src = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: "tan" } }).jpeg().toBuffer();
  let reads = 0;
  const load = async () => { reads++; return new Response(src); };
  const read = (allow: boolean, etag?: string) => inboxPreviewResponse(
    new Request("https://example.test/photo", { headers: etag ? { "If-None-Match": etag } : {} }),
    ["whatsapp", "private", "image"], load, async () => allow);
  assert.equal((await read(false)).status, 404);
  const granted = await read(true);
  const etag = granted.headers.get("ETag")!;
  assert.ok(etag);
  assert.equal(granted.headers.get("Vary"), "Cookie");
  assert.equal(granted.headers.get("Cache-Control"), "private, no-cache");
  assert.equal((await sharp(Buffer.from(await granted.arrayBuffer())).metadata()).width, 640);
  assert.equal((await read(false, etag)).status, 404);
  assert.equal((await read(true, etag)).status, 304);
  assert.equal(reads, 1);
});

test("bursts are rate limited while preserving all invalidated ids", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 5000 });
  const batches: string[][] = [];
  const pump = createInboxEventPump(async event => { batches.push(event.ids); }, 200, 1000);
  pump.push({ ids: ["1"], all: false });
  t.mock.timers.tick(200);
  await Promise.resolve();
  for (let i = 2; i <= 50; i++) pump.push({ ids: [String(i)], all: false });
  t.mock.timers.tick(999);
  assert.equal(batches.length, 1);
  t.mock.timers.tick(1);
  pump.stop();
  assert.equal(batches.length, 2);
  assert.equal(new Set(batches.flat()).size, 50);
});
