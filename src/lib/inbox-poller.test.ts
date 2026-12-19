import assert from "node:assert/strict";
import test from "node:test";
import { createInboxPoller } from "./inbox-poller";

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test("slow refreshes never overlap and stopping cancels future polls", async () => {
  let calls = 0;
  let release!: () => void;
  const poller = createInboxPoller({ intervalMs: 10, run: async () => {
    calls++;
    await new Promise<void>(resolve => { release = resolve; });
  } });
  try {
    await wait(5);
    poller.wake();
    await wait(30);
    assert.equal(calls, 1);
    poller.stop();
    release();
    await wait(20);
    assert.equal(calls, 1);
  } finally { poller.stop(); }
});

test("failures back off, recover, and disabled tabs do no work", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 5000 });
  let calls = 0;
  let enabled = false;
  const failures: unknown[] = [];
  const poller = createInboxPoller({ intervalMs: 20, enabled: () => enabled, onError: error => failures.push(error), run: async () => {
    calls++;
    if (calls === 1) throw Error("provider unavailable");
    return true;
  } });
  try {
    t.mock.timers.tick(30);
    assert.equal(calls, 0);
    enabled = true;
    poller.wake();
    t.mock.timers.tick(0);
    await Promise.resolve();
    assert.equal(calls, 1);
    t.mock.timers.tick(39);
    assert.equal(calls, 1, "first retry waits twice the normal interval");
    t.mock.timers.tick(1);
    assert.equal(calls, 2);
    await Promise.resolve();
    t.mock.timers.tick(20);
    assert.equal(calls, 3, "success restores the regular interval");
    assert.equal(failures.length, 1);
  } finally { poller.stop(); }
});
