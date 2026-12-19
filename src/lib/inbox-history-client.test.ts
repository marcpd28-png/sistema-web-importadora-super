import assert from "node:assert/strict";
import test from "node:test";
import { formatReplyWait, isReplyOverdue } from "./inbox-wait";
import { mergeMessengerPreview, mergeSocialHistory, precedingQuestions } from "./inbox-history-client";
import { createInboxSingleFlight } from "./inbox-single-flight";
import { readInboxResponse } from "./inbox-response";
import { hasContactDetails } from "./bot-studio/suggestions";
import { messengerActivity, socialPreview, type SocialMessage } from "./social-inbox";

const message: SocialMessage = {
  id: "1", text: "Consulta", createdAt: "2026-12-17T12:00:00Z",
  contactInboxId: "2", messageType: "incoming", deletedAt: null, sendError: null,
};

test("the wait starts at the first incoming message after the latest successful reply", () => {
  const reply = { ...message, id: "2", messageType: "outgoing", createdAt: "2026-12-17T12:01:00Z" };
  const next = { ...message, id: "3", createdAt: "2026-12-17T12:02:00Z" };
  const followUp = { ...message, id: "4", createdAt: "2026-12-17T12:08:00Z" };
  const failed = { ...reply, id: "5", sendError: "error", createdAt: "2026-12-17T12:09:00Z" };
  const messages = [message, reply, next, followUp, failed];
  assert.equal(messengerActivity(messages).pendingSince, Date.parse(next.createdAt));
  assert.equal(messengerActivity(messages.reverse()).pendingSince, Date.parse(next.createdAt));
  assert.equal(messengerActivity([message, reply]).pendingSince, null);
  assert.equal(messengerActivity([message, reply, { ...next, createdAt: reply.createdAt }]).pendingSince, Date.parse(reply.createdAt));
});

test("only pending Messenger chats waiting strictly longer than 24 hours are overdue", () => {
  const since = Date.parse(message.createdAt);
  const threshold = since + 86_400_000;
  const chat = { needsReply: true, pendingSince: since, activityAt: threshold - 60000 };
  assert.equal(isReplyOverdue(chat, threshold - 1), false);
  assert.equal(isReplyOverdue(chat, threshold), false);
  assert.equal(isReplyOverdue(chat, threshold + 1), true);
  assert.equal(isReplyOverdue({ ...chat, needsReply: false }, threshold + 1), false);
  assert.equal(isReplyOverdue({ needsReply: true, activityAt: since }, threshold + 1), true);
  assert.equal(isReplyOverdue({ needsReply: true }, threshold + 1), false);
});

test("wait labels include elapsed days and never show negative minutes", () => {
  const since = Date.parse(message.createdAt);
  const label = (minutes: number) => formatReplyWait(since, since + minutes * 60000);
  assert.equal(label(-1), "< 1 min");
  assert.equal(label(0.99), "< 1 min");
  assert.equal(label(1), "1 min");
  assert.equal(label(60), "1 h");
  assert.equal(label(135), "2 h 15 min");
  assert.equal(label(1440), "1 d");
  assert.equal(label(1592), "1 d 2 h 32 min");
});

test("Messenger keeps incoming messages pending through failed sends, local drafts and provider events", () => {
  const outgoing = { ...message, id: "2", messageType: "outgoing", createdAt: "2026-12-17T12:01:00Z", text: "Hola" };
  for (const ignored of [
    { ...outgoing, sendError: "Error" }, { ...outgoing, deletedAt: "today" },
    { ...outgoing, id: "pending:1" }, { ...outgoing, messageType: "activity" },
    { ...outgoing, text: "You took over this chat from your AI agent." },
  ]) {
    const row = messengerActivity([ignored, message]);
    assert.equal(row.needsReply, true);
    assert.equal(row.preview, "Consulta");
  }
  assert.equal(messengerActivity([message, outgoing]).needsReply, false);
  assert.equal(messengerActivity([outgoing, message]).needsReply, false);
  assert.equal(messengerActivity([{ ...message, deletedAt: "today" }]).needsReply, null);
  assert.equal(messengerActivity([]).needsReply, null);
});

test("Messenger isolates the channel and shows an incoming file even without text", () => {
  const row = socialPreview({
    id: "123", botEnabled: false,
    contactInboxes: [{ id: "2", channel: "messenger", inboxId: "1", lastIncomingMessageAt: null, inbox: { name: "Tienda" } }],
    messages: [
      { ...message, id: "3", contactInboxId: "other", messageType: "outgoing", createdAt: "2026-12-17T12:01:00Z" },
      { ...message, text: null },
    ],
  }, "messenger");
  assert.equal(row.needsReply, true);
  assert.equal(row.preview, "Archivo adjunto");
});

test("a list containing only a failed reply keeps the customer's chat pending after reload", () => {
  const row = socialPreview({
    id: "123", botEnabled: false,
    contactInboxes: [{ id: "2", channel: "messenger", inboxId: "1", lastIncomingMessageAt: message.createdAt, inbox: { name: "Tienda" } }],
    messages: [{ ...message, messageType: "outgoing", sendError: "Private provider details" }],
  }, "messenger");
  assert.equal(row.needsReply, true);
  assert.equal(row.preview, "Envío fallido");
  assert.equal(row.pendingSince, Date.parse(message.createdAt));
});

test("a late refresh preserves the latest reply state but picks up the new advisor", () => {
  const answered = { ...messengerActivity([message]), needsReply: false, assignedAdvisorName: "Ana" };
  const question = { ...answered, activityAt: answered.activityAt + 1, needsReply: true, preview: "Precio" };
  const result = mergeMessengerPreview(question, { ...answered, assignedAdvisorName: "Kimberlin" });
  assert.deepEqual(result, { ...question, assignedAdvisorName: "Kimberlin" });
  assert.equal(mergeMessengerPreview(result, { ...answered, activityAt: result.activityAt + 1 }).needsReply, false);
});

test("simultaneous new customer messages take priority over a send acknowledgement", () => {
  const reply = { ...message, id: "2", messageType: "outgoing", text: "Respuesta" };
  for (const messages of [[message, reply], [reply, message]]) {
    assert.equal(messengerActivity(messages).needsReply, true);
  }
  const pending = messengerActivity([message]);
  const answered = messengerActivity([reply]);
  assert.deepEqual(mergeMessengerPreview(pending, answered), pending);
  assert.deepEqual(mergeMessengerPreview(answered, pending), pending);
});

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

test("Messenger adding its source id updates the same outgoing bubble through sent and read", () => {
  const ack: SocialMessage = { ...message, messageType: "outgoing", senderType: "api", sourceId: null };
  const sent: SocialMessage = { ...ack, sourceId: "mid.1", receipt: "sent" };
  const read: SocialMessage = { ...sent, receipt: "read" };
  const history = mergeSocialHistory([ack], [sent]);
  assert.deepEqual(history, [sent]);
  assert.equal(mergeSocialHistory(history, [{ ...sent }]), history);
  const seen = mergeSocialHistory(history, [read]);
  assert.deepEqual(seen, [read]);
  assert.deepEqual(mergeSocialHistory(seen, [ack, sent]), [read], "a stale page cannot undo a receipt");
  const failed = { ...ack, sendError: "No se pudo entregar" };
  assert.deepEqual(mergeSocialHistory(history, [failed]), [failed]);
  const deleted = { ...ack, text: null, deletedAt: "2026-12-17T12:10:00Z" };
  assert.deepEqual(mergeSocialHistory(seen, [deleted]), [deleted]);
});

test("a replaced source id does not duplicate a row or hide a separate identical reply", () => {
  const ack = { ...message, messageType: "outgoing", senderType: "api", sourceId: "local" };
  const sent: SocialMessage = { ...ack, sourceId: "mid.1", receipt: "sent" };
  const repeat = { ...sent, id: "2", sourceId: "mid.2" };
  assert.deepEqual(mergeSocialHistory([ack], [sent, repeat]), [sent, repeat]);
  assert.deepEqual(mergeSocialHistory([], [ack, sent, repeat]), [sent, repeat]);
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
