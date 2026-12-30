import assert from "node:assert/strict";
import test from "node:test";
import { nextPresence, presenceLabel } from "./web-presence";

const start = Date.parse("2026-12-30T04:59:00Z");
const event = (seq: number, visible = true, id = "one") => ({ id, seq, visible });

test("una segunda pestaña mantiene la conexión y una salida tardía no la reabre", () => {
  const p = nextPresence(null, event(1), start)!;
  const both = nextPresence(p, event(1, true, "two"), start + 10_000)!;
  const one = nextPresence(both, event(3, false), start + 20_000)!;
  assert.equal(one.onlineSince?.getTime(), start);
  assert.equal(one.onlineUntil?.getTime(), start + 65_000);
  assert.equal(nextPresence(one, event(2), start + 21_000), null);
  const left = nextPresence(one, event(2, false, "two"), start + 22_000)!;
  assert.equal(left.onlineSince, null);
  assert.equal(left.onlineUntil, null);
  assert.equal(left.lastSeenAt.getTime(), start + 22_000);
  assert.equal(nextPresence(left, event(4), start + 24_000)?.onlineSince?.getTime(), start + 24_000);
});

test("un corte de red caduca y la siguiente conexión empieza de nuevo", () => {
  const first = nextPresence(null, event(1), start)!;
  const second = nextPresence(first, event(2), start + 20_000)!;
  assert.equal(second.onlineSince?.getTime(), start);
  assert.equal(nextPresence(second, event(3), start + 80_000)?.onlineSince?.getTime(), start + 80_000);
  const state = { onlineSince: start, onlineUntil: start + 75_000, lastSeenAt: start + 20_000 };
  assert.equal(presenceLabel(state, start + 30_000).text, "En línea desde 23:59");
  assert.equal(presenceLabel(state, start + 75_000).text, "Desconectado · Última conexión 29/12/2026 a las 23:59");
  assert.equal(presenceLabel({ ...state, onlineUntil: null }, start + 30_000).text, "Desconectado · Última conexión hoy a las 23:59");
});
