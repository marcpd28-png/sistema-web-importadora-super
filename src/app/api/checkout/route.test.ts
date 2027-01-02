import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { PrismaClient } from "@prisma/client";

const loadRoute = createRequire(path.resolve("src/app/api/checkout/route.test.ts"));
const paymentMessage = "El pago con tarjeta no está disponible temporalmente. Inténtalo más tarde o elige otro medio de pago.";
const database = {
  order: {
    count: async () => 0,
    create: async ({ data }: { data: Record<string, unknown> }) => ({ id: "order-test", ...data }),
  },
  promoCode: { findUnique: async () => { throw new Error("Unexpected promo lookup in checkout fixture"); } },
};

async function checkout(t: TestContext, options: {
  environment: string;
  key?: string;
  mock?: string;
  method?: string;
  province?: unknown;
  rejected?: boolean;
}) {
  const envNames = ["NODE_ENV", "CULQI_SECRET_KEY", "ENABLE_PAYMENT_MOCK"];
  const previous = envNames.map((name) => process.env[name]);
  t.after(() => envNames.forEach((name, index) => {
    if (previous[index] === undefined) delete process.env[name];
    else process.env[name] = previous[index];
  }));
  Object.assign(process.env, {
    NODE_ENV: options.environment,
    CULQI_SECRET_KEY: options.key ?? "",
    ENABLE_PAYMENT_MOCK: options.mock ?? "",
  });

  const savedOrders: Record<string, unknown>[] = [];
  const previousPrisma = global.prismaGlobal;
  global.prismaGlobal = database as unknown as PrismaClient;
  t.after(() => { global.prismaGlobal = previousPrisma; });
  let countCalls = 0;
  database.order.count = async () => { countCalls++; return 0; };
  database.order.create = async ({ data }: { data: Record<string, unknown> }) => {
    savedOrders.push(data);
    return { id: "order-test", ...data };
  };
  const logs: unknown[][] = [];
  t.mock.method(console, "error", (...args: unknown[]) => logs.push(args));
  const requests: { url: string; init?: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), init });
    return Response.json(options.rejected
      ? { user_message: "Tarjeta rechazada." }
      : { id: "chr_test", outcome: { type: "venta_exitosa" } },
    { status: options.rejected ? 402 : 200 });
  });

  // Re-evaluate the route's startup configuration for each isolated environment.
  delete loadRoute.cache[loadRoute.resolve("./route.ts")];
  const { POST } = loadRoute("./route.ts") as typeof import("./route");
  const response = await POST(new Request("http://localhost/api/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token: options.method === "MANUAL" ? undefined : "tkn_test",
      paymentMethod: options.method ?? "CULQI",
      customer: { name: "Cliente de prueba", phone: "51900000000", email: "test@example.invalid" },
      items: [{ code: "P-1", name: "Producto", unitPrice: 12.5, quantity: 2 }],
      deliveryType: options.province ? "PROVINCE" : "PICKUP",
      shalom: options.province,
      address: options.province ? "Solo una ciudad" : undefined,
    }),
  }));
  return { response, body: await response.json(), savedOrders, requests, logs, countCalls };
}

const destination = {district:"Huánuco",area:"Huánuco",agency:"JR MAYRO",recipient:"Ana",
  surnames:"Pérez Ruiz",phone:"900000001",dni:"00123456"};

test("Provincia rechaza datos incompletos antes de cobrar o crear la orden", async t => {
  const result = await checkout(t, {environment:"production",key:"sk_test_fixture",province:{...destination,dni:""}});
  assert.equal(result.response.status,400);
  assert.equal(result.requests.length,0);
  assert.equal(result.savedOrders.length,0);
});

test("Provincia conserva el DNI, el contacto y la dirección de la agencia elegida", async t => {
  const result = await checkout(t, {environment:"production",method:"MANUAL",province:destination});
  assert.equal(result.response.status,200);
  const order = result.savedOrders[0];
  assert.equal(order.customerDocumentNumber,destination.dni);
  assert.equal(order.customerName,"Ana Pérez Ruiz");
  assert.equal(order.customerPhone,destination.phone);
  assert.match(String(order.customerAddress),/^Shalom · JR MAYRO · .+ · Huánuco$/);
  assert.ok(!JSON.stringify(result.body).includes(destination.dni));
});

for (const options of [
  { environment: "production" },
  { environment: "production", mock: "true" },
  { environment: "production", key: "   ", mock: "true" },
  { environment: "development" },
  { environment: "test" },
  { environment: "test", mock: "false" },
  { environment: "development", mock: "TRUE" },
]) {
  test(`Culqi fails closed: ${JSON.stringify(options)}`, async (t) => {
    const result = await checkout(t, options);
    assert.equal(result.response.status, 500);
    assert.deepEqual(result.body, { message: paymentMessage });
    assert.equal("success" in result.body, false);
    assert.equal("status" in result.body, false);
    assert.equal(result.savedOrders.length, 0);
    assert.equal(result.countCalls, 0);
    assert.equal(result.requests.length, 0);
    assert.equal(result.logs.length, 1);
    assert.doesNotMatch(result.logs.flat().map(String).join(" "), /tkn_test|test@example/);
  });
}

for (const environment of ["development", "test"]) {
  test(`explicit mock works in ${environment}`, async (t) => {
    const result = await checkout(t, { environment, mock: "true" });
    assert.equal(result.response.status, 200);
    assert.equal(result.body.success, true);
    assert.equal(result.body.status, "PAID");
    assert.equal(result.savedOrders.length, 1);
    assert.match(String(result.savedOrders[0].culqiChargeId), /^sim_\d+$/);
    assert.equal(result.requests.length, 0);
  });
}

for (const environment of ["production", "development"]) {
  test(`configured Culqi keeps its request and response in ${environment}`, async (t) => {
    const result = await checkout(t, { environment, key: "sk_test_fixture", mock: "true" });
    assert.equal(result.response.status, 200);
    assert.equal(result.body.status, "PAID");
    assert.equal(result.body.orderId, "order-test");
    assert.equal(result.body.total, 25);
    assert.equal(result.body.receipt.total, 25);
    assert.equal(result.savedOrders[0].culqiChargeId, "chr_test");
    assert.equal(result.requests.length, 1);
    const request = result.requests[0];
    assert.equal(request.url, "https://api.culqi.com/v2/charges");
    assert.equal(request.init?.method, "POST");
    assert.deepEqual(request.init?.headers, {
      "Content-Type": "application/json", Authorization: "Bearer sk_test_fixture",
    });
    assert.deepEqual(JSON.parse(String(request.init?.body)), {
      amount: 2500, currency_code: "PEN", email: "test@example.invalid", source_id: "tkn_test",
      description: "Pedido Importadora Super - Cliente de prueba", capture: true,
    });
    assert.equal(result.logs.length, 0);
  });
}

test("declined Culqi payment never creates a paid order", async (t) => {
  const result = await checkout(t, { environment: "production", key: "sk_test_fixture", rejected: true });
  assert.equal(result.response.status, 500);
  assert.deepEqual(result.body, { message: "Tarjeta rechazada." });
  assert.equal(result.savedOrders.length, 0);
  assert.equal(result.countCalls, 0);
});

test("manual checkout without a Culqi key stays pending", async (t) => {
  const result = await checkout(t, { environment: "production", method: "MANUAL" });
  assert.equal(result.response.status, 200);
  assert.equal(result.body.status, "PENDING");
  assert.equal(result.savedOrders[0].culqiChargeId, null);
  assert.equal(result.requests.length, 0);
});
