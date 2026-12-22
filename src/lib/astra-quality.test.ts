import test from "node:test";
import assert from "node:assert/strict";
import { assess, waitForReply, type QualityTurn } from "./astra-quality";
const catalog = new Set(["N2564", "N1434"]);
const now = +new Date();
function check(
  input: string,
  reply = "",
  prior = "",
  elapsed = waitForReply,
  ordered = false,
  agent = false,
) {
  const turns: QualityTurn[] = [
    {
      id: "a",
      role: "bot",
      content: prior,
      createdAt: new Date(now - elapsed - 60000),
    },
    {
      id: "q",
      role: "customer",
      content: input,
      createdAt: new Date(now - elapsed),
    },
  ];
  if (reply)
    turns.push({
      id: "r",
      role: agent ? "agent" : "bot",
      content: reply,
      createdAt: new Date(now - elapsed + 1000),
    });
  const result = assess(turns, "q", catalog, now, ordered);
  return typeof result === "string" ? result : (result?.category ?? null);
}
test("Keeps an explicit code and a single prior quote in context", () => {
  assert.equal(check("sí", "¿Qué producto buscas?", "N2564 S/ 77"), "context");
  assert.equal(
    check("sí", "¿Qué producto buscas?", "N2564 S/ 77 y N1434 S/ 80"),
    null,
  );
  assert.equal(check("ya te dije", "", "¿Qué código?"), "context");
  assert.equal(check("N2564", "¿Qué producto buscas?"), "context");
});
test("Only contrasts quoted catalog codes or recognizable families", () => {
  assert.equal(check("N2564", "N1434 S/ 29"), "product");
  assert.equal(check("N2564", "No hay stock, otra opción N1434 S/ 29"), null);
  assert.equal(check("N2564", "N2564 S/ 30, N1434 S/ 29"), null);
  assert.equal(check("busco parlantes", "Ventilador S/ 20"), "product");
  assert.equal(
    check("busco parlantes", "Ventilador S/ 20", "", waitForReply, false, true),
    null,
  );
  assert.equal(check("No es ese", "", "N2564 S/ 77"), "product");
});
test("Waits for assistance, excludes orders, opt-outs and explicit next steps", () => {
  assert.equal(check("Lo quiero", "", "", waitForReply - 1), "wait");
  assert.equal(check("Precio por mayor"), "inquiry");
  assert.equal(check("¿Hay stock?", "", "", 1800000), "sale");
  assert.equal(check("Precio por cambio de garantía", "", "", 1800000), null);
  assert.equal(check("Lo quiero"), "sale");
  assert.equal(check("Lo quiero", "", "", waitForReply, true), null);
  assert.equal(check("No lo quiero"), null);
  assert.equal(check("Quiero comprar", "Aquí tienes el catálogo"), "sale");
  assert.equal(
    check("Quiero comprar", "Abre el catálogo y confirma tu pedido"),
    null,
  );
  assert.equal(check("Lo quiero", "Hola", "", 0, false, true), null);
  assert.equal(check("Precio", "N2564 S/ 77"), "quote");
  assert.equal(check("Precio", "N2564 S/ 77", "", 3600000), "sale");
  assert.equal(
    check("Precio", "N2564 S/ 77 ¿Cuántos deseas?", "", 3600000),
    null,
  );
});
