import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { WebSocketServer } from "ws";
import { jwtVerify } from "jose";
import { resolveRealtimeMember, subscribeInboxRealtime } from "./social-inbox-realtime";
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean, timeout = 6000) { const end = Date.now() + timeout; while (!check()) { if (Date.now() > end) throw Error("Timed out"); await sleep(20); } }
test("socket autenticado se comparte, reconecta, filtra datos y cierra al salir la última pestaña", async () => {
  const previous = { ...process.env }; let memberAllowed = true, connections = 0;
  const secret = "fixture-secret-not-used-in-production";
  const member = { id: "9", userId: "8", workspaceId: "7", role: "agent", permissions: { contacts: false } };
  const server = createServer((_request, response) => { response.writeHead(memberAllowed ? 200 : 404, { "Content-Type": "application/json" }); response.end(JSON.stringify(memberAllowed ? member : {})); });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  const wss = new WebSocketServer({ server });
  const tokens: Promise<void>[] = [];
  wss.on("connection", (socket, req) => {
    connections++;
    tokens.push((async () => {
      const token = new URL(req.url!, "http://localhost").searchParams.get("token")!;
      const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { audience: "workspace:7" });
      assert.equal(payload.userId, "8"); assert.equal(payload.purpose, "member-connect");
    })());
    socket.on("message", raw => {
      assert.deepEqual(JSON.parse(raw.toString()), { type: "subscribe", topics: ["chat"] });
      socket.send(JSON.stringify({ eventType: "messageCreated", data: { conversationId: "123", text: "private content" } }));
    });
  });
  let closeA = () => {}, closeB = () => {};
  try {
    Object.assign(process.env, { SOCIAL_INBOX_API_TOKEN: "fixture", SOCIAL_INBOX_INTERNAL_API_URL: `http://127.0.0.1:${port}`, SOCIAL_INBOX_REALTIME_URL: `ws://127.0.0.1:${port}`, SOCIAL_INBOX_REALTIME_SECRET: secret, SOCIAL_INBOX_WORKSPACE_ID: "7", SOCIAL_INBOX_REALTIME_MEMBERS: JSON.stringify({ "test@example.test": { memberId: "9", userId: "8" } }) });
    const verified = await resolveRealtimeMember("test@example.test");
    const events: unknown[] = [], states: boolean[] = [];
    closeA = subscribeInboxRealtime("test@example.test", verified, { event: value => events.push(value), status: value => states.push(value) });
    closeB = subscribeInboxRealtime("test@example.test", verified, { event: () => {}, status: () => {} });
    await until(() => events.length === 1);
    assert.equal(connections, 1); assert.deepEqual(events[0], { ids: ["123"], all: false });
    for (const socket of wss.clients) socket.terminate();
    await until(() => connections === 2 && events.length === 2);
    assert.ok(states.includes(false) && states.includes(true));
    closeA(); assert.equal(wss.clients.size, 1); closeB(); await until(() => wss.clients.size === 0);
    memberAllowed = false; await assert.rejects(resolveRealtimeMember("test@example.test"));
    await assert.rejects(resolveRealtimeMember("unmapped@example.test"));
    await Promise.all(tokens);
  } finally {
    closeA(); closeB(); for (const socket of wss.clients) socket.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]; Object.assign(process.env, previous);
  }
});

test("Messenger administrativo exige el usuario web configurado y el titular vigente del mismo espacio", async () => {
  const previous = { ...process.env };
  const owner = { id: "9", userId: "8", workspaceId: "7", role: "owner" };
  const server = createServer((_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(owner));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const port = (server.address() as { port: number }).port;
    Object.assign(process.env, {
      SOCIAL_INBOX_API_TOKEN: "test", SOCIAL_INBOX_REALTIME_SECRET: "test",
      SOCIAL_INBOX_INTERNAL_API_URL: `http://127.0.0.1:${port}`,
      SOCIAL_INBOX_WORKSPACE_ID: "7", SOCIAL_INBOX_REALTIME_MEMBERS: "{}",
      SOCIAL_INBOX_MESSENGER_ADMIN: JSON.stringify({ webUserId: "admin-id", memberId: "9", userId: "8" }),
    });
    const admin = { messengerAdminId: "admin-id" };
    assert.deepEqual(await resolveRealtimeMember(admin), owner);
    await assert.rejects(resolveRealtimeMember({ messengerAdminId: "other" }));
    await assert.rejects(resolveRealtimeMember("admin@example.test"));
    for (const key of ["id", "userId", "workspaceId", "role"] as const) {
      const original = owner[key];
      owner[key] = key === "role" ? "agent" : "10";
      await assert.rejects(resolveRealtimeMember(admin));
      owner[key] = original;
    }
    delete process.env.SOCIAL_INBOX_MESSENGER_ADMIN;
    await assert.rejects(resolveRealtimeMember(admin));
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
});
