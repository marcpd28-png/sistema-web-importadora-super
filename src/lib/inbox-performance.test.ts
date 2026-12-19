import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { historyPageResponse } from "./history-page-response";
import { historyWindow, HISTORY_WINDOW_SIZE } from "./history-window";
import { inboxPreviewResponse } from "./inbox-preview-response";
import { createInboxEventPump } from "./inbox-realtime-client";
import { createHistoryIntent } from "./history-intent";
import { createPreparedHistories } from "./prepared-histories";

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
