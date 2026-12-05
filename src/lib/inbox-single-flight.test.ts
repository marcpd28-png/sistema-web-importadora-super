import test from "node:test";
import assert from "node:assert/strict";
import { createInboxSingleFlight } from "./inbox-single-flight";

test("slow polls share one read, but completed reads are never reused", async () => {
  const reader = createInboxSingleFlight();
  let release!: (value: number) => void;
  let calls = 0;
  const read = () => { calls++; return new Promise<number>(resolve => { release = resolve; }); };
  const first = reader.run("chat", read);
  const second = reader.run("chat", read);
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(first, second);
  release(1);
  assert.equal(await first, 1);
  assert.equal(await reader.run("chat", async () => ++calls), 2);
});

test("a read after sending does not reuse an earlier history response", async () => {
  const reader = createInboxSingleFlight();
  let finishOld!: (value: string) => void;
  let finishNew!: (value: string) => void;
  const old = reader.run("chat", () => new Promise<string>(resolve => { finishOld = resolve; }));
  const fresh = reader.run("chat", () => new Promise<string>(resolve => { finishNew = resolve; }), true);
  await Promise.resolve();
  finishOld("before send");
  await old;
  assert.equal(reader.run("chat", async () => "unexpected duplicate"), fresh);
  finishNew("after send");
  assert.equal(await fresh, "after send");
});

test("failed reads can retry and other conversations do not wait", async () => {
  const reader = createInboxSingleFlight();
  await assert.rejects(reader.run("failed", async () => { throw new Error("timeout"); }), /timeout/);
  assert.equal(await reader.run("failed", async () => "recovered"), "recovered");
  void reader.run("slow", () => new Promise(() => {}));
  assert.equal(await reader.run("other", async () => "ready"), "ready");
});
