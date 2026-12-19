import assert from "node:assert/strict";
import { test } from "node:test";
import { POST as events } from "../app/api/telegram/events/route";
import { POST as typing } from "../app/api/admin/conversations/[id]/typing/route";

test("retired endpoints ignore inbound events and advisor typing", () => {
  for (const endpoint of [events, typing]) {
    const response = endpoint();
    assert.equal(response.status, 410);
    assert.equal(response.body, null);
  }
});
