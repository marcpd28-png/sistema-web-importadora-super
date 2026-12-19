import test from "node:test";
import assert from "node:assert/strict";
import { clearInboxDrafts, createInboxDraftStore } from "./inbox-drafts";
function storage() {
  const values = new Map<string, string>();
  return { get length() { return values.size; }, key: (i: number) => [...values.keys()][i] ?? null, getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); }, removeItem: (k: string) => { values.delete(k); } };
}
test("los textos se conservan por cliente y canal tras recargar la misma sesión", () => {
  const disk = storage(); const a = createInboxDraftStore("session-a", disk);
  a.set("messenger:1", { text: "Cotización A", attachment: null });
  a.set("messenger:2", { text: "Cotización B", attachment: null });
  a.set("tiktok:1", { text: "Consulta TikTok", attachment: null });
  const reload = createInboxDraftStore("session-a", disk);
  assert.equal(reload.get("messenger:1").text, "Cotización A");
  assert.equal(reload.get("messenger:2").text, "Cotización B");
  assert.equal(reload.get("tiktok:1").text, "Consulta TikTok");
  assert.equal(createInboxDraftStore("session-b", disk).get("messenger:1").text, "");
});
test("adjuntos quedan en memoria y no se escriben al almacenamiento", () => {
  const disk = storage(), file = new File(["private-file"], "quote.pdf");
  const store = createInboxDraftStore("a", disk); store.set("1", { text: "Detalle", attachment: file });
  assert.equal(store.get("1").attachment, file);
  assert.equal(createInboxDraftStore("a", disk).get("1").attachment, null);
  assert.ok(!disk.getItem(disk.key(0)!)!.includes("quote.pdf"));
});
test("borrar un borrador confirmado no afecta otros clientes y logout limpia todo", () => {
  const disk = storage(); disk.setItem("unrelated", "keep");
  const store = createInboxDraftStore("a", disk);
  store.set("1", { text: "A", attachment: null }); store.set("2", { text: "B", attachment: null });
  store.set("1", { text: "", attachment: null });
  assert.equal(store.get("2").text, "B");
  clearInboxDrafts(disk); assert.equal(disk.length, 1); assert.equal(disk.getItem("unrelated"), "keep");
});
test("caducidad, cuota y almacenamiento corrupto no impiden redactar", () => {
  const disk = storage(); let now = 10000; const store = createInboxDraftStore("a", disk, () => now);
  store.set("1", { text: "Old", attachment: null }); now += 8 * 60 * 60 * 1000;
  assert.equal(store.get("1").text, "");
  disk.setItem("super:inbox-drafts:v1:a", "{broken");
  const corrupt = createInboxDraftStore("a", disk); assert.equal(corrupt.get("1").text, "");
  const limited = createInboxDraftStore("b", { ...disk, setItem() { throw Error("quota"); } });
  limited.set("2", { text: "Available", attachment: null }); assert.equal(limited.get("2").text, "Available");
});
