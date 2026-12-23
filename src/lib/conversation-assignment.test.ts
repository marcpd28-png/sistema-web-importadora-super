import assert from "node:assert/strict";
import test from "node:test";
import {
  advisorConversationScope,
  canTransferConversation,
  isAdvisorSupportedChannel,
  isConversationAssignedToAdvisor,
} from "./conversation-assignment";

test("la cola del asesor incluye chats libres y propios, nunca chats de otro asesor", () => {
  assert.deepEqual(advisorConversationScope("kimberly"), {
    OR: [
      { assignedUserId: null, channel: { not: "WEB" } },
      { assignedUserId: null, channel: "WEB", status: "REQUIERE_ASESOR", id: { startsWith: "web_" } },
      { assignedUserId: null, channel: "WEB", status: "ESPERANDO_CLIENTE", botEnabled: true, id: { startsWith: "web_" },
        messages: { some: { OR: [
          { senderType: "BOT", direction: "OUTBOUND", status: "sent", id: { startsWith: "astra-web-" } },
          { senderType: "CUSTOMER", direction: "INBOUND", id: { startsWith: "shop:" } },
        ] } } },
      { assignedUserId: "kimberly" },
    ],
  });
  assert.equal(isConversationAssignedToAdvisor(null, "kimberly"), true);
  assert.equal(isConversationAssignedToAdvisor("kimberly", "kimberly"), true);
  assert.equal(isConversationAssignedToAdvisor("candy", "kimberly"), false);
});

test("WhatsApp reemplaza a Telegram en la bandeja de asesoras", () => {
  assert.equal(isAdvisorSupportedChannel("WHATSAPP"), true);
  assert.equal(isAdvisorSupportedChannel("TELEGRAM"), false);
  assert.equal(isAdvisorSupportedChannel("WEB"), true);
});

test("solo el dueño actual o Mark pueden transferir una conversación", () => {
  assert.equal(canTransferConversation({ assignedUserId: "kimberly", actorId: "kimberly", isMessagingOwner: false }), true);
  assert.equal(canTransferConversation({ assignedUserId: "kimberly", actorId: "candy", isMessagingOwner: false }), false);
  assert.equal(canTransferConversation({ assignedUserId: "kimberly", actorId: "mark", isMessagingOwner: true }), true);
  assert.equal(canTransferConversation({ assignedUserId: null, actorId: "kimberly", isMessagingOwner: false }), false);
});
