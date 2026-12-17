import assert from "node:assert/strict";
import test from "node:test";
import { mergeSocialHistory, precedingQuestions } from "./inbox-history-client";
import { createInboxSingleFlight } from "./inbox-single-flight";
import { readInboxResponse } from "./inbox-response";
import { hasContactDetails } from "./bot-studio/suggestions";
import type { SocialMessage } from "./social-inbox";

const message: SocialMessage = {
  id: "1", text: "Consulta", createdAt: "2026-12-17T12:00:00Z",
  contactInboxId: "2", messageType: "incoming", deletedAt: null, sendError: null,
};

test("a repeated page does not repaint a long history, but receipts, edits and deletions do", () => {
  const history = Array.from({ length: 2000 }, (_, i) => ({
    ...message, id: String(i), createdAt: new Date(1000 * i).toISOString(),
  }));
  const latest = structuredClone(history.slice(-50));
  assert.equal(mergeSocialHistory(history, latest), history);
  const next = mergeSocialHistory(history, [
    { ...latest[0], receipt: "read" },
    { ...latest[1], text: "Corrección" },
    { ...latest[2], text: null, deletedAt: "today" },
  ]);
  assert.equal(next[0], history[0]);
  assert.equal(next[1950].receipt, "read");
  assert.equal(next[1951].text, "Corrección");
  assert.equal(next[1952].text, null);
});

test("the provider echo still replaces the acknowledgment and earlier pages remain ordered", () => {
  const sent = { ...message, messageType: "outgoing", sourceId: "abc", senderType: "api" };
  const echo = { ...sent, id: "3", senderType: "user" };
  const older = { ...message, id: "0", createdAt: "2026-12-17T11:00:00Z" };
  assert.deepEqual(mergeSocialHistory([sent], [echo, older]), [older, echo]);
});

test("the preceding question is computed once per row", () => {
  let calls = 0;
  const result = precedingQuestions(["A", null, null, "B", null], row => { calls++; return row; });
  assert.deepEqual(result, ["", "A", "A", "A", "B"]);
  assert.equal(calls, 5);
});

test("a realtime refresh can wait for the first page without blocking a different chat", async () => {
  const reads = createInboxSingleFlight();
  let complete!: () => void;
  const initial = reads.run("first", () => new Promise<void>(resolve => { complete = resolve; }));
  assert.equal(reads.inFlight("first"), initial);
  assert.equal(reads.inFlight("second"), undefined);
  await Promise.resolve();
  complete();
  await initial;
  assert.equal(reads.inFlight("first"), undefined);
});

test("access failures retain the status required to clear private data", async () => {
  for (const status of [401, 403]) {
    await assert.rejects(readInboxResponse(new Response(null, { status })), { status: 403 });
  }
});

test("proposals exclude obvious contact details", () => {
  for (const value of ["demo@example.test", "+51 900 000 000", "https://example.test", "12345678"]) {
    assert.equal(hasContactDetails(value), true);
  }
  assert.equal(hasContactDetails("¿Hay stock del N1234?"), false);
});
