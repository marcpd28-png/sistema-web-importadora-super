import assert from "node:assert/strict";
import test from "node:test";
import { extractCatalogTechnicalAttributes } from "./catalog-technical-attributes";

test("distingue amperios de umbrales comerciales, rangos de tiempo y conectores", () => {
  const text = "A PARTIR DE 3 A MÁS. Edad de 6 a 12 años. 3 años de garantía. USB-A 2.0 a USB-C. Salida 7.5 A 100W y 5V/2A.";
  assert.deepEqual(extractCatalogTechnicalAttributes(text).filter(a => a.key === "corriente").map(a => a.value), ["7.5 A", "2 A"]);
});

test("conserva la unidad real en nombres de parlantes, baterías y cámaras del ERP", () => {
  const values = extractCatalogTechnicalAttributes('Parlante Bluetooth 6.5PULGADAS, monitor 24", 90,000mAh, cámara NHC-IP10 y audífono IP9.');
  assert.deepEqual(values.map(v => v.value), ["Sí (versión no indicada)", "90000 mAh", "6.5 pulgadas", "24 pulgadas"]);
});

test("extrae atributos técnicos literales y normaliza sus unidades", () => {
  const attributes = extractCatalogTechnicalAttributes(
    "Audífonos Bluetooth 5.3, batería 500 mAh, potencia 66W, USB-C, IPX5 y cámara 12MP.",
  );

  assert.deepEqual(attributes, [
    { key: "bluetooth", label: "Bluetooth", value: "5.3" },
    { key: "potencia", label: "Potencia", value: "66 W" },
    { key: "bateria", label: "Batería", value: "500 mAh" },
    { key: "camara", label: "Cámara", value: "12 MP" },
    { key: "proteccion-ip", label: "Protección IP", value: "IPX5" },
    { key: "usb-c", label: "USB-C", value: "Sí" },
  ]);
});

test("separa memoria, RAM, resolución y conectividad sin valores implícitos", () => {
  const attributes = extractCatalogTechnicalAttributes(
    "Tablet 8GB RAM + 256GB, pantalla 10 pulgadas 1920x1080, Wi-Fi y HDMI.",
  );

  assert.deepEqual(attributes, [
    { key: "ram", label: "RAM", value: "8 GB" },
    { key: "capacidad", label: "Capacidad", value: "256 GB" },
    { key: "resolucion", label: "Resolución", value: "1920 × 1080" },
    { key: "tamano-pulgadas", label: "Tamaño indicado", value: "10 pulgadas" },
    { key: "wifi", label: "Wi-Fi", value: "Sí" },
    { key: "hdmi", label: "HDMI", value: "Sí" },
  ]);
});
