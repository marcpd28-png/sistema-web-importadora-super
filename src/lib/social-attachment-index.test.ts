import test from "node:test";
import assert from "node:assert/strict";
import { createAttachmentIndex } from "./social-attachment-index";

const message = { id: "m1", contactInboxId: "inbox", deletedAt: null, attachments: [{ id: "a1", url: "/storage/image", name: "photo.jpg" }] };

test("already authorized message pages resolve attachments without another provider lookup", () => {
  let now = 100;
  const cache = createAttachmentIndex(() => now, 15, 2);
  cache.remember("workspace:messenger", "1", "inbox", [message]);
  assert.deepEqual(cache.find("workspace:messenger", "1", "m1", "a1"), message.attachments[0]);
  assert.equal(cache.find("other-workspace", "1", "m1", "a1"), undefined);
  assert.equal(cache.find("workspace:messenger", "2", "m1", "a1"), undefined);
  assert.equal(cache.find("workspace:messenger", "1", "m1", "wrong"), null);
  now = 115;
  assert.equal(cache.find("workspace:messenger", "1", "m1", "a1"), undefined);
});

test("deletion and inbox changes invalidate cached attachments; a late older response cannot restore them", () => {
  let now = 10;
  const cache = createAttachmentIndex(() => now);
  cache.remember("scope", "1", "inbox", [message], 10);
  now = 20;
  cache.remember("scope", "1", "inbox", [{ ...message, deletedAt: "today" }], 20);
  cache.remember("scope", "1", "inbox", [message], 15);
  assert.equal(cache.find("scope", "1", "m1", "a1"), null);
  now = 30;
  cache.remember("scope", "1", "other-inbox", [message], 30);
  assert.equal(cache.find("scope", "1", "m1", "a1"), null);
});

test("cache is bounded and slow responses cannot extend the metadata lifetime", () => {
  const cache = createAttachmentIndex(() => 100, 15, 2);
  for (const id of ["1", "2", "3"]) cache.remember("scope", id, "inbox", [message]);
  assert.equal(cache.find("scope", "1", "m1", "a1"), undefined);
  assert.ok(cache.find("scope", "3", "m1", "a1"));
  cache.remember("scope", "4", "inbox", [message], 80);
  assert.equal(cache.find("scope", "4", "m1", "a1"), undefined);
});

test("old page locations are scoped, bounded and expire independently of file metadata", () => {
  let now = 100;
  const cache = createAttachmentIndex(() => now, 15, 2);
  for (const id of ["1", "2", "3"]) cache.remember("scope", id, "inbox", [message], now, "older");
  now += 20;
  assert.equal(cache.find("scope", "3", "m1", "a1"), undefined);
  assert.equal(cache.pageCursor("scope", "1", "m1"), undefined);
  assert.equal(cache.pageCursor("elsewhere", "3", "m1"), undefined);
  assert.equal(cache.pageCursor("scope", "3", "m1"), "older");
  now += 10 * 60_000;
  assert.equal(cache.pageCursor("scope", "3", "m1"), undefined);
});
