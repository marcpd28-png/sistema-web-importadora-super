import assert from "node:assert/strict";
import test from "node:test";
import { addFacebookDemoReply, filterFacebookDemoComments, initialFacebookDemoState, parseFacebookDemoState } from "./facebook-comments-demo";

test("la prueba de comentarios mantiene el borrador y la respuesta en el navegador sin publicar", t => {
  const network = t.mock.method(globalThis, "fetch", () => { throw new Error("Unexpected network request"); });
  const [comment] = filterFacebookDemoComments(initialFacebookDemoState, "pending", "", "all");
  assert.ok(comment);
  const state = { ...initialFacebookDemoState, drafts: { [comment.id]: "Prueba" } };
  const reply = { id: "1", text: "  Prueba  ", createdAt: new Date().toISOString() };
  const updated = addFacebookDemoReply(state, comment.id, reply);
  assert.equal(updated.drafts[comment.id], "");
  assert.equal(updated.replies[comment.id][0].text, "Prueba");
  assert.equal(addFacebookDemoReply(updated, comment.id, reply), updated);
  const restored = parseFacebookDemoState(JSON.stringify(updated));
  assert.ok(filterFacebookDemoComments(restored, "resolved", comment.author, comment.postId).some(c => c.id === comment.id));
  assert.equal(network.mock.callCount(), 0);
});
