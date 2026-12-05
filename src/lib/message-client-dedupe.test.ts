import assert from "node:assert/strict";
import test from "node:test";
import { mergeChatMessages, type MergeableChatMessage } from "./message-client-dedupe";

type TestMessage = MergeableChatMessage & { content: string };

test("a persisted outgoing message replaces its optimistic bubble by request id", () => {
  const requestId = "3bd5b7d8-1a79-48d2-a118-0dda6c243a73";
  const optimistic: TestMessage = {
    id: "m-new-1762210915000",
    content: "si es compatible",
    createdAt: "2026-11-03T17:41:55.000Z",
    externalMessageId: null,
    metadata: { requestId },
    status: "sending",
  };
  const persisted: TestMessage = {
    ...optimistic,
    id: "waout:3bd5b7d8-1a79-48d2-a118-0dda6c243a73",
    externalMessageId: "wamid.confirmed",
    status: "accepted",
  };

  const merged = mergeChatMessages([optimistic], [persisted]);
  assert.deepEqual(merged.map((message) => message.id), [persisted.id]);
});

test("same-text messages without a shared request id remain visible", () => {
  const first: TestMessage = {
    id: "first",
    content: "si es compatible",
    createdAt: "2026-11-03T17:41:55.000Z",
    externalMessageId: null,
    metadata: null,
    status: "delivered",
  };
  const second: TestMessage = { ...first, id: "second", createdAt: "2026-11-03T17:41:57.000Z" };

  assert.deepEqual(mergeChatMessages([first], [second]).map((message) => message.id), ["first", "second"]);
});

test("legacy duplicate bot rows collapse without hiding repeated customer messages", () => {
  const legacyBot: TestMessage = {
    id: "bot-first",
    content: "¿Cuál eliges?",
    createdAt: "2026-09-26T22:58:02.000Z",
    externalMessageId: null,
    metadata: { agentId: "rocky-simulator" },
    status: "sent",
    direction: "OUTBOUND",
    senderType: "BOT",
    messageType: "TEXT",
    mediaUrl: null,
  };
  const duplicateBot = { ...legacyBot, id: "bot-second", createdAt: "2026-09-26T22:58:02.700Z" };
  const repeatedCustomer: TestMessage = {
    ...legacyBot,
    id: "customer-first",
    senderType: "CUSTOMER",
    direction: "INBOUND",
    externalMessageId: "provider-1",
    metadata: { provider: "ycloud" },
  };
  const repeatedCustomerAgain = {
    ...repeatedCustomer,
    id: "customer-second",
    externalMessageId: "provider-2",
  };

  assert.deepEqual(
    mergeChatMessages([legacyBot, duplicateBot, repeatedCustomer, repeatedCustomerAgain], [])
      .map((message) => message.id),
    ["customer-first", "customer-second", "bot-second"],
  );
});

test("legacy Rocky retries collapse across the copied inbound event and reply", () => {
  const incoming: TestMessage = {
    id: "customer-first",
    content: "camara espia",
    createdAt: "2026-09-26T22:28:26.100Z",
    externalMessageId: "rocky-sim:request-1",
    metadata: { agentId: "rocky-simulator" },
    status: "delivered",
    direction: "INBOUND",
    senderType: "CUSTOMER",
    messageType: "TEXT",
    mediaUrl: null,
  };
  const duplicateIncoming = {
    ...incoming,
    id: "customer-second",
    createdAt: "2026-09-26T22:28:26.450Z",
    externalMessageId: "rocky-sim:request-2",
  };

  assert.deepEqual(
    mergeChatMessages([incoming, duplicateIncoming], []).map((message) => message.id),
    ["customer-second"],
  );
});
