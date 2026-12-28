import assert from "node:assert/strict";
import test from "node:test";
import { mergeMobileChatPages, type MobileChannel, type MobileChatRow } from "./mobile-inbox";

function chat(channel: MobileChannel, id: string, pendingSince: number | null, activityAt = 20): MobileChatRow {
  return { channel, id, pendingSince, activityAt, name: id, preview: "", assignee: null };
}

test("the merged queue orders chats across the four channels and keeps equal IDs from distinct channels", () => {
  const whatsapp = chat("whatsapp", "1", 10);
  const web = chat("web", "1", 8);
  const messenger = chat("messenger", "1", 13);
  const tiktok = chat("tiktok", "1", 4);
  const pages = [whatsapp, web, messenger, tiktok].map(row => ({ rows: [row], pendingCount: 1, next: null }));
  assert.deepEqual(mergeMobileChatPages(pages, "pending"), [tiktok, web, whatsapp, messenger]);
});

test("newer pending rows wait behind a channel whose older conversations are still paginated", () => {
  const first = chat("messenger", "a", 4);
  const second = chat("messenger", "b", 9);
  const incoming = chat("web", "a", 12);
  const paged = { rows: [first], pendingCount: 2, next: 2 };
  const complete = { rows: [incoming], pendingCount: 1, next: null };
  assert.deepEqual(mergeMobileChatPages([paged, complete], "pending"), [first]);
  assert.deepEqual(mergeMobileChatPages([{ ...paged, rows: [first, second], next: null }, complete], "pending"),
    [first, second, incoming]);
});

test("history and assigned views sort by latest activity instead of waiting time", () => {
  const old = chat("messenger", "a", 1, 10);
  const recent = chat("tiktok", "a", null, 30);
  const page = { rows: [old, recent], pendingCount: 1, next: null };
  for (const view of ["mine", "all"] as const) {
    assert.deepEqual(mergeMobileChatPages([page], view), [recent, old]);
  }
  assert.deepEqual(mergeMobileChatPages([page], "pending", "activity"), [recent, old]);
});
