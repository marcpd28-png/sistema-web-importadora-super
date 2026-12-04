import assert from "node:assert/strict";
import test from "node:test";
import { POST } from "./route";

test("retired webhook acknowledges without reading or storing customer data", async () => {
  const response = await POST();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true, processed: false, retired: true });
});
