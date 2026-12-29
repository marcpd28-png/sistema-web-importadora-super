import assert from "node:assert/strict";
import { test } from "node:test";
import { shalomOffices } from "./shalom-directory";
import branchData from "./shalom-offices.json";
import regions from "../components/catalog/entrega/ubigeo.json";
import {
  dispatchDay,
  districts,
  quoteValidity,
  quoteDelivery,
  searchDestinations,
  storePickup,
} from "./delivery-quote";

test("Cada destino provincial reconoce agencias de su departamento y rechaza combinaciones inventadas", () => {
  for(const [region,province,names] of regions) {
    const area = province===region ? region : province+" · "+region;
    for (const district of names.split("|")) {
      const offices=shalomOffices(district,area);
      assert.ok(offices.length>0,district+" / "+area);
      assert.ok(offices.every(o=>o.name && o.address));
      assert.equal(new Set(offices.map(o=>o.name)).size,offices.length);
    }
  }
  assert.equal(Object.keys(branchData).length,new Set(regions.map(r=>r[0])).size);
  assert.deepEqual(shalomOffices("Huánuco","Arequipa"),[]);
  assert.deepEqual(shalomOffices("Huánuco","Ubicación por validar"),[]);
  assert.ok(shalomOffices("Huánuco","Huánuco").some(o=>o.name==="JR MAYRO"));
  assert.ok(shalomOffices("Arequipa","Arequipa").some(o=>o.name==="AV PARRA 379"));
  assert.ok(!shalomOffices("Tarapoto","San Martín").some(o=>o.name==="FIORI"));
});

test("Villa María encuentra todas sus agencias por distrito, incluso nombres sin VMT", () => {
  const district = searchDestinations(districts, "villa maria")[0];
  assert.equal(district.name, "Villa María del Triunfo");
  assert.deepEqual(shalomOffices(district.name, district.area).map(row => row.name).sort(), [
    "AV. LIMA - VMT", "AV. VILLA MARIA", "LA TABLADA ZONA NUEVA", "LAS CONCHITAS", "NUEVA ESPERANZA VMT", "PESQUERO",
  ]);
  assert.ok(shalomOffices("Cercado del Callao", "Callao").length);
  assert.deepEqual(shalomOffices(district.name, "Callao"), []);
  assert.deepEqual(shalomOffices("La Punta", "Callao"), []);
  assert.ok(!shalomOffices("Villa El Salvador", "Lima").some(row => row.name === "PESQUERO"));
});

test("El tarifario distingue 50 distritos y conserva 4 pendientes", () => {
  assert.equal(districts.length, 50);
  assert.equal(new Set(districts.map((row) => row.name)).size, 50);
  assert.equal(districts.filter((d) => d.area === "Callao").length, 7);
  assert.deepEqual(
    [1000, 1200, 1500, null].map((price) => districts.filter((row) => row.price === price).length),
    [23, 7, 16, 4],
  );
  assert.deepEqual(
    districts.filter((d) => d.price === null).map((d) => d.name),
    ["Barranco", "Breña", "Lince", "Ventanilla"],
  );
  for (const d of districts) {
    const result = quoteDelivery(7790, { mode: "lima", district: d.name, address: "" });
    assert.equal(result.total, d.price === null ? null : 7790 + d.price);
    assert.equal(result.review, d.price === null);
  }
});
test("Nombres abreviados y sin tildes no cambian el distrito elegido", () => {
  for (const [text, name, price] of [
    ["SJL", "San Juan de Lurigancho", 1200],
    ["chosica", "Lurigancho (Chosica)", 1500],
    ["SMP", "San Martín de Porres", 1000],
    ["SJM", "San Juan de Miraflores", 1200],
    ["ate", "Ate", 1200],
    ["surco", "Santiago de Surco", 1000],
    ["jesus maria", "Jesús María", 1000],
    ["mi peru", "Mi Perú", 1500],
    ["callao", "Cercado del Callao", 1000],
    ["brena", "Breña", null],
    ["VMT", "Villa María del Triunfo", 1200],
  ] as const) {
    const found = searchDestinations(districts, text);
    assert.equal(found[0]?.name, name);
    assert.equal(found[0]?.price, price);
  }
  assert.equal(quoteDelivery(7700, { mode: "lima", district: "Otro", address: "" }).total, null);
});
test("El recojo ofrece costo cero y la dirección de la tienda", () => {
  assert.deepEqual(quoteDelivery(7700, { mode: "pickup" }), { total: 7700, fee: 0, review: false });
  assert.ok(storePickup.address.includes("Abancay 752"));
  assert.ok(storePickup.map.includes("Abancay+752"));
  assert.doesNotMatch(storePickup.address, /305|tercer/i);
});
test("El pago de Super excluye el flete, incluso si vence o cambia la tarifa de Shalom", () => {
  const q = {
    origin: "Lima",
    agency: "JR MAYRO",
    amount: 1600,
    quantity: 1,
    service: "Terrestre",
    size: "M",
    days: 2,
    readAt: Date.now(),
  } as const;
  const request = { mode: "shalom" as const, destination: "Huánuco", agency: q.agency, quantity: 1, quote: q };
  assert.deepEqual(quoteDelivery(7700, request), { total: 8700, fee: 1000, atAgency: 1600, review: false });
  for (const quote of [
    null,
    { ...q, agency: "OTRA" },
    { ...q, quantity: 2 },
    { ...q, amount: -100 },
    { ...q, amount: NaN },
    { ...q, amount: 1.5 },
    { ...q, readAt: Date.now() - quoteValidity },
  ]) {
    assert.deepEqual(quoteDelivery(7700, { ...request, quote }), {
      total: 8700,
      fee: 1000,
      atAgency: null,
      review: false,
    });
  }
});
test("El traslado a Shalom se cobra una sola vez por debajo de S/ 300 en Lima y provincias", () => {
  for (const [destination, agency] of [["Villa María del Triunfo", "PESQUERO"], ["Huánuco", "JR MAYRO"]]) {
    const choice = { mode: "shalom", destination, agency, quantity: 4, quote: null } as const;
    for (const [subtotal, fee] of [[29999, 1000], [30000, 0], [30001, 0]]) {
      assert.deepEqual(quoteDelivery(subtotal, choice), { total: subtotal + fee, fee, atAgency: null, review: false });
    }
  }
  assert.equal(quoteDelivery(30000, { mode: "lima", district: "Ate", address: "" }).total, 31200);
});

test("Despacho al día siguiente del pedido en Lima, incluso a fin de mes o año", () => {
  assert.match(dispatchDay(new Date("2026-12-25T04:59:59Z")), /25 de diciembre/);
  assert.match(dispatchDay(new Date("2026-12-25T05:00:00Z")), /26 de diciembre/);
  assert.match(dispatchDay(new Date("2027-01-01T04:59:59Z")), /1 de enero/);
});
test("El L84 no admite el importe del paquete simulado ni una segunda caja", () => {
  const choice = { mode: "shalom", destination: "Huánuco", agency: "JR MAYRO", quantity: 1, code: "L84" } as const;
  const q = {
    agency: choice.agency,
    origin: "JR. RAYMONDI",
    quantity: 1,
    amount: 2200,
    days: 2,
    service: "Terrestre",
    size: "custom",
    readAt: Date.now(),
    parcel: { code: "L84", length: 48, width: 38, height: 29, kg: 11.2 },
  } as const;
  assert.deepEqual(quoteDelivery(34500, { ...choice, quote: q }), {
    total: 34500,
    fee: 0,
    atAgency: 2200,
    review: false,
  });
  assert.equal(quoteDelivery(34500, { ...choice, quote: { ...q, size: "M", parcel: undefined } }).atAgency, null);
  assert.equal(quoteDelivery(34500, { ...choice, quantity: 2, quote: { ...q, quantity: 2 } }).atAgency, null);
  assert.equal(quoteDelivery(34500, { ...choice, quote: { ...q, parcel: { ...q.parcel, kg: 5 } } }).atAgency, null);
});

test("Sin medidas, se permite pagar el producto solo al elegir una agencia", () => {
  const choice = {
    mode: "shalom",
    destination: "Huánuco",
    agency: "JR MAYRO",
    quantity: 3,
    code: "N2564",
    quote: null,
  } as const;
  assert.deepEqual(quoteDelivery(20100, choice), { total: 21100, fee: 1000, atAgency: null, review: false });
  for (const change of [{ destination: "" }, { agency: " " }, { quantity: 0 }, { quantity: 1.5 }]) {
    const result = quoteDelivery(20100, { ...choice, ...change });
    assert.equal(result.total, null);
    assert.equal(result.review, true);
  }
  assert.equal(quoteDelivery(0, choice).total, null);
});
