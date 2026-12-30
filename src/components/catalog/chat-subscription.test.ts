import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { chatSubscription } from "./chat-subscription";

const key = new Uint8Array(65).fill(4);
const publicKey = Buffer.from(key).toString("base64url");
function browser(state: "missing" | "expired" | "changed" | "ok", onRemove = () => {}) {
  const calls: string[] = [];
  const subscription = state === "missing" ? null : {
    options: { applicationServerKey: state === "changed" ? new ArrayBuffer(65) : key.buffer },
    expirationTime: state === "expired" ? Date.now() - 1 : null,
    unsubscribe: async () => { calls.push("remove"); onRemove(); return true; },
  };
  const manager = {
    getSubscription: async () => subscription,
    subscribe: async (options: PushSubscriptionOptionsInit) => {
      assert.equal(options.userVisibleOnly, true);
      assert.deepEqual(options.applicationServerKey, key);
      calls.push("subscribe");
      return { endpoint: "new" };
    },
  } as unknown as PushManager;
  return { manager, calls, subscription };
}

for (const state of ["missing", "expired", "changed", "ok"] as const) {
  test("suscripción con permiso vigente: " + state, async () => {
    const { manager, calls, subscription } = browser(state);
    const result = await chatSubscription(manager, publicKey, () => true);
    if (state === "ok") assert.equal(result, subscription);
    else assert.equal(result?.endpoint, "new");
    assert.deepEqual(calls, state === "ok" ? [] : state === "missing" ? ["subscribe"] : ["remove", "subscribe"]);
  });
}

test("no reactivar tras cambiar de sesión o revocar avisos", async () => {
  let allowed = true;
  const { manager, calls } = browser("changed", () => { allowed = false; });
  assert.equal(await chatSubscription(manager, publicKey, () => false), null);
  assert.deepEqual(calls, []);
  assert.equal(await chatSubscription(manager, publicKey, () => allowed), null);
  assert.deepEqual(calls, ["remove"]);
});

test("una clave malformada no elimina la suscripción actual", async () => {
  const { manager, calls } = browser("ok");
  await assert.rejects(chatSubscription(manager, "bad", () => true));
  assert.deepEqual(calls, []);
});

const script = readFileSync("public/asistente-sw.js", "utf8");
const binding = randomUUID();
const id = randomUUID();
const payloads = [
  { data: { kind: "message" }, title: "Importaciones Super", fragment: "mensaje" },
  { data: { id, video: false }, title: "Llamada de voz · Importaciones Super", fragment: "llamada" },
  { data: { id, video: true }, title: "Videollamada · Importaciones Super", fragment: "llamada" },
];

for (const state of ["closed", "hidden", "closing", "unavailable"]) {
  for (const { data, title, fragment } of payloads) {
    test(title + " con la página " + state, async () => {
      const handlers: Record<string, (event: object) => void> = {};
      const notices: { title: string; options: NotificationOptions }[] = [];
      const opened: string[] = [];
      const clients = {
        matchAll: async () => {
          if (state === "unavailable") throw new Error("window unavailable");
          if (state === "closed") return [];
          return [{ url: "https://store.test/asistente", visibilityState: state === "hidden" ? "hidden" : "visible",
            postMessage: () => { throw new Error("page discarded"); } }];
        },
        openWindow: async (url: string) => opened.push(url),
      };
      const self = {
        clients, addEventListener: (name: string, handler: (event: object) => void) => { handlers[name] = handler; },
        registration: { showNotification: async (title: string, options: NotificationOptions) => notices.push({ title, options }) },
      };
      runInNewContext(script, { self, URL, MessageChannel, clearTimeout, setTimeout });
      let pending: Promise<void> | undefined;
      const waitUntil = (work: Promise<void>) => { pending = work; };
      handlers.push({ data: { json: () => ({ ...data, binding, until: Date.now() + 30000 }) }, waitUntil });
      await pending;
      assert.equal(notices.length, 1);
      assert.equal(notices[0].title, title);
      assert.ok(!notices[0].options.silent);
      handlers.notificationclick({ notification: { data: notices[0].options.data, close() {} }, waitUntil });
      await pending;
      assert.deepEqual(opened, ["/asistente#" + fragment + "=" + binding]);
    });
  }
}
