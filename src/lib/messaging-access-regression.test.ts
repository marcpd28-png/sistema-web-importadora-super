import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const ownerOnlyHandlers = [
  "../app/api/admin/conversations/simulate/route.ts",
  "../app/api/admin/social/[channel]/route.ts",
  "../app/api/admin/social/[channel]/uploads/route.ts",
];

const advisorInboxHandlers = [
  "../app/api/admin/conversations/route.ts",
  "../app/api/admin/conversations/[id]/route.ts",
  "../app/api/admin/conversations/[id]/messages/route.ts",
];

const assignmentHandler = "../app/api/admin/conversations/[id]/assignment/route.ts";

test("los controles sensibles de mensajería continúan bajo el guard de administrador", () => {
  for (const path of ownerOnlyHandlers) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(source, /getMessagingOwnerSession/);
    assert.match(source, /status:\s*403/);
  }
});

test("La devolución a Superbot exige una acción explícita y conserva la autorización por cola", () => {
  const handler = readFileSync(new URL("../app/api/admin/social/[channel]/route.ts", import.meta.url), "utf8");
  const patchHandler = handler.slice(handler.indexOf("export async function PATCH"));
  const inbox = readFileSync(new URL("../components/admin/messages/SocialInbox.tsx", import.meta.url), "utf8");

  assert.match(patchHandler, /getMessagingOwnerSession/);
  assert.match(patchHandler, /sameOrigin\(request\)/);
  assert.match(patchHandler, /if \(channel === "messenger"\) return .*409/);
  const control = readFileSync(new URL("./social-control.ts", import.meta.url), "utf8");
  const native = readFileSync(new URL("../components/admin/messages/MessagesWorkspace.tsx", import.meta.url), "utf8");
  assert.match(inbox,/onTake=\{\(\)=>void changeControl\(false\)\}/);
  assert.match(inbox,/onReturn=\{\(\)=>void changeControl\(true\)\}/);
  assert.match(control,/await requireSocialQueueAccess/);
  assert.match(control,/if\(action==="read"\)/);
  assert.match(control,/await setDeskAutomation\(channel,\s*id,\s*resume,/);
  assert.match(handler,/await assertSocialResponder\(session,\s*channel,\s*conversationId\)/);
  const ownership = control.indexOf("queue.advisorId !== actor.userId || previous?.ownerId !== actor.userId");
  assert.ok(ownership >= 0 && ownership < control.indexOf("await setDeskAutomation"));
  assert.doesNotMatch(native.slice(native.indexOf("const handleSelectConversation"),native.indexOf("const handleBackToConversations")),/claimConversation/);
});

test("Super Bot es el único motor local publicable desde el centro de mensajes", () => {
  const removed = [
    "../app/api/admin/automations/route.ts",
    "../app/api/admin/automations/[id]/route.ts",
    "../app/api/admin/automations/[id]/publish/route.ts",
    "../app/api/webhook/n8n/execution-status/route.ts",
    "../lib/automations/n8n-provider.ts",
  ];

  for (const path of removed) {
    assert.equal(existsSync(new URL(path, import.meta.url)), false, `${path} no debe reintroducir otro motor`);
  }

  const sidebar = readFileSync(new URL("../components/admin/messages/layout/MessagesSidebar.tsx", import.meta.url), "utf8");
  const schema = readFileSync(new URL("../../prisma/schema.prisma", import.meta.url), "utf8");
  const studio = readFileSync(new URL("../app/admin/mensajes/automatizaciones/page.tsx", import.meta.url), "utf8");
  assert.match(studio, /requireMessagingOwner\(\)/);
  assert.match(studio, /<BotStudio/);
  assert.doesNotMatch(studio + sidebar, /n8n/i);
  assert.doesNotMatch(schema, /n8nWebhookUrl|model Automation\b|automationRevision/);
});

test("la bandeja autorizada permite asesores sin abrir controles sensibles", () => {
  for (const path of advisorInboxHandlers) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(source, /getMessageCenterSession/);
    assert.match(source, /status:\s*403/);
  }

  const advisorLayout = readFileSync(new URL("../app/asesor/mensajes/layout.tsx", import.meta.url), "utf8");
  const advisorInbox = readFileSync(new URL("../app/asesor/mensajes/page.tsx", import.meta.url), "utf8");
  assert.match(advisorLayout, /requireAdvisor/);
  assert.match(advisorInbox, /canManageBot=\{false\}/);
});

test("un asesor no puede usar IDs para entrar a conversaciones de simulación", () => {
  for (const path of advisorInboxHandlers.slice(1)) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(source, /isAdvisorConversationAccessible/);
  }

  const service = readFileSync(new URL("./messages-service.ts", import.meta.url), "utf8");
  const simulationGuard = service.indexOf('conversation.contact.externalId?.startsWith("SIMULATOR:")');
  const transportDispatch = service.indexOf("return sendWhatsAppMessage");

  assert.ok(simulationGuard >= 0, "el envío debe rechazar los contactos de simulación");
  assert.ok(transportDispatch >= 0, "el servicio delega únicamente al transporte conectado");
  assert.ok(simulationGuard < transportDispatch, "el rechazo debe ocurrir antes de llegar al transporte");
});

test("la exclusividad de la bandeja se aplica al listado, lectura y envío", () => {
  const list = readFileSync(new URL("../app/api/admin/conversations/route.ts", import.meta.url), "utf8");
  const detail = readFileSync(new URL("../app/api/admin/conversations/[id]/route.ts", import.meta.url), "utf8");
  const messages = readFileSync(new URL("../app/api/admin/conversations/[id]/messages/route.ts", import.meta.url), "utf8");
  const service = readFileSync(new URL("./messages-service.ts", import.meta.url), "utf8");
  const whatsapp = readFileSync(new URL("./ycloud-send.ts", import.meta.url), "utf8");

  assert.match(list, /advisorId:\s*session\.userId/);
  assert.match(service, /advisorConversationScope\(scope\.advisorId\)/);
  assert.match(detail, /isAdvisorConversationAccessible\(id, session\.userId\)/);
  assert.match(messages, /isAdvisorConversationAccessible\(id, session\.userId\)/);
  assert.match(messages, /admin:\s*canManageMessaging\(session\)/);
  assert.match(service, /expectedAssigneeId = options\.admin\s*\? conversation\.assignedUserId \?\? agentId\s*: agentId/);
  assert.match(whatsapp, /assignedUserId:\s*expectedAssigneeId/);
});

test("la toma y derivación usan una ruta controlada por el propietario actual", () => {
  const assignment = readFileSync(new URL(assignmentHandler, import.meta.url), "utf8");
  const service = readFileSync(new URL("./messages-service.ts", import.meta.url), "utf8");

  assert.match(assignment, /getMessageCenterSession/);
  assert.match(assignment, /claimConversation/);
  assert.match(assignment, /transferConversation/);
  assert.match(assignment, /admin:\s*isMessagingOwner/);
  assert.match(service, /if \(existing.assignedUserId && existing.assignedUserId !== advisorId\) \{/);
  assert.match(service, /canTransferConversation/);
  assert.match(service, /status:\s*\{ in: \["pending", "sending"\] \}/);
  assert.match(service, /unreadCount:\s*Math\.max\(existing\.unreadCount, 1\)/);
});

test("la interfaz reserva el centro de mensajes para perfiles con acceso administrativo", () => {
  const messagesLayout = readFileSync(new URL("../app/admin/mensajes/layout.tsx", import.meta.url), "utf8");
  const adminNav = readFileSync(new URL("../components/admin/admin-nav.tsx", import.meta.url), "utf8");
  const mobileDock = readFileSync(new URL("../components/admin/admin-sidebar.tsx", import.meta.url), "utf8");

  assert.match(messagesLayout, /requireMessagingOwner/);
  assert.match(adminNav, /requiresMessagingAccess/);
  assert.match(mobileDock, /requiresMessagingAccess/);
});

test("los dos paneles ofrecen los mismos cuatro canales con una bandeja web propia", async () => {
  const { messageChannelLinks } = await import("../components/admin/messages/channel-navigation");
  for (const panel of ["admin", "asesor"] as const) {
    const channels = messageChannelLinks(panel);
    assert.deepEqual(channels.map(({ label, href, unreadKey }) => [label, href, unreadKey]), [
      ["WhatsApp", `/${panel}/mensajes/whatsapp`, "whatsapp"],
      ["Chat Web", `/${panel}/mensajes/web`, "web"],
      ["Messenger", `/${panel}/mensajes/messenger`, undefined],
      ["TikTok", `/${panel}/mensajes/tiktok`, undefined],
    ]);
    for (const { href } of channels) assert.ok(existsSync(new URL(`../app${href}/page.tsx`, import.meta.url)), href);
    const webPage = readFileSync(new URL(`../app/${panel}/mensajes/web/page.tsx`, import.meta.url), "utf8");
    assert.match(webPage, /initialChannel="WEB"/);
    assert.match(webPage, panel === "admin" ? /requireMessagingOwner\(\)/ : /requireAdvisor\(\)/);
  }
  const assistant = readFileSync(new URL("../app/admin/mensajes/asistente/page.tsx", import.meta.url), "utf8");
  assert.match(assistant, /redirect\("\/admin\/mensajes\/web"\)/);
});

test("WhatsApp oficial sustituye a Telegram en los menús y conserva el control de acceso", () => {
  for (const file of ["../components/admin/admin-nav.tsx", "../components/admin/messages/layout/MessagesSidebar.tsx",
    "../components/advisor/advisor-message-channel-nav.tsx"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(source, /messageChannelLinks\("(admin|asesor)"\)/);
    assert.doesNotMatch(source, /telegram/i);
  }
  const dock = readFileSync(new URL("../components/admin/admin-sidebar.tsx", import.meta.url), "utf8");
  // The mobile dock opens the unified inbox. The individual channels are checked above.
  for (const panel of ["admin", "asesor"]) {
    assert.ok(dock.includes('href: "/' + panel + '/mensajes", label: "Mensajes"'));
  }
  assert.match(dock, /href: "\/asesor\/abonos", label: "Abonos"/);
  assert.doesNotMatch(dock, /telegram/i);
  const legacy = readFileSync(new URL("../app/admin/mensajes/telegram/page.tsx", import.meta.url), "utf8");
  assert.match(legacy, /redirect\("\/admin\/mensajes\/whatsapp"\)/);
  for (const file of ["../app/admin/mensajes/whatsapp/page.tsx", "../app/asesor/mensajes/page.tsx"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(source, /initialChannel="WHATSAPP"/);
    assert.match(source, /requireMessagingOwner|requireAdvisor/);
  }
});
test("el layout asesor mantiene serializables las props del componente cliente", () => {
  const advisorLayout = readFileSync(new URL("../app/asesor/layout.tsx", import.meta.url), "utf8");
  const mobileDock = readFileSync(new URL("../components/admin/admin-sidebar.tsx", import.meta.url), "utf8");

  assert.match(advisorLayout, /<AdminSidebar mobileLabel="Asesor" variant="advisor">/);
  assert.doesNotMatch(advisorLayout, /destinations=/);
  assert.match(mobileDock, /const advisorDestinations/);
  assert.match(mobileDock, /variant === "advisor" \? advisorDestinations : defaultDestinations/);
});
