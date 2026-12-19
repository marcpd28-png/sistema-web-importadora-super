import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { historyPageResponse } from "./history-page-response";
import { historyWindow, HISTORY_WINDOW_SIZE } from "./history-window";
import { inboxPreviewResponse } from "./inbox-preview-response";
import { createInboxEventPump } from "./inbox-realtime-client";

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
