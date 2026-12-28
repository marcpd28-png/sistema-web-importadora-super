import { STORE_ORDER_HASH, storeChatHref } from "./cart-events";
import assert from "node:assert/strict";
import test from "node:test";
import {
  reconcileCartItems,
  useCartStore,
  type CartItem,
} from "@/components/catalog/cart-store";
import type { CatalogProduct } from "@/lib/store";

test("la tienda abre el chat normal vacío o la revisión de un carrito sin enviar datos en el enlace", () => {
  assert.equal(storeChatHref(false), "/asistente");
  const url = new URL(storeChatHref(true), "https://tienda.test");
  assert.equal(url.origin, "https://tienda.test");
  assert.equal(url.pathname, "/asistente");
  assert.equal(url.search, "");
  assert.equal(url.hash, STORE_ORDER_HASH);
  assert.equal(url.hash, "#pedido-tienda");
});

test("agregar varias veces suma unidades sin superar el stock", () => {
  const previous = useCartStore.getState().items;
  try {
    useCartStore.setState({ items: [] });
    const product = buildProduct({ stockUnits: 5 });
    useCartStore.getState().addItem(product, "unit", 2);
    assert.equal(useCartStore.getState().items[0].quantity, 2);
    useCartStore.getState().addItem(product, "unit", 2);
    assert.equal(useCartStore.getState().items[0].quantity, 4);
    useCartStore.getState().addItem(product, "unit", 2);
    assert.equal(useCartStore.getState().items[0].quantity, 5);
  } finally {
    useCartStore.setState({ items: previous });
  }
});

test("restar hasta cero solo quita las unidades del modelo elegido y permite volver a agregarlo", () => {
  const previous = useCartStore.getState().items;
  try {
    useCartStore.setState({ items: [] });
    const product = buildProduct({ stockUnits: 10, unitsPerBox: 4 });
    const other = buildProduct({ id: "product-2", code: "SKU-2" });
    const cart = useCartStore.getState();
    const quantities = () => useCartStore.getState().items.map(item => [item.key, item.quantity]);
    cart.addItem(product, "unit");
    cart.addItem(other, "unit", 2);
    cart.addItem(product, "box");
    cart.addItem(product, "unit");
    cart.setQuantity("product-1:unit", 1);
    assert.deepEqual(quantities(), [["product-1:unit", 1], ["product-2:unit", 2], ["product-1:box", 1]]);
    cart.setQuantity("product-1:unit", 0);
    assert.deepEqual(quantities(), [["product-2:unit", 2], ["product-1:box", 1]]);
    cart.addItem(product, "unit");
    assert.deepEqual(quantities(), [["product-2:unit", 2], ["product-1:box", 1], ["product-1:unit", 1]]);
  } finally {
    useCartStore.setState({ items: previous });
  }
});

function buildProduct(
  overrides: Partial<CatalogProduct> = {},
): CatalogProduct {
  return {
    id: "product-1",
    code: "SKU-1",
    slug: "product-1",
    name: "Producto actualizado",
    description: null,
    technicalSpecs: null,
    brand: null,
    category: null,
    categoryId: null,
    imageUrl: "/uploads/products/new.webp",
    sourceImageUrl: "https://erp.example.com/photo.jpg",
    localImageUrl: "/uploads/products/new.webp",
    media: [],
    primaryMedia: {
      id: "local-image",
      type: "IMAGE",
      url: "/uploads/products/new.webp",
      altText: "Producto actualizado",
      sortOrder: -1,
    },
    unitLabel: "unidad",
    unitPrice: 25,
    wholesalePrice: 20,
    wholesaleMinQty: 3,
    boxPrice: null,
    unitsPerBox: null,
    stockUnits: 3,
    isVisible: true,
    isFeatured: false,
    syncEnabled: true,
    hasPhoto: true,
    lastSyncedAt: "2026-07-06T10:00:00.000Z",
    updatedAt: "2026-07-06T10:00:00.000Z",
    ...overrides,
  };
}

const staleItem: CartItem = {
  key: "product-1:unit",
  id: "product-1",
  code: "SKU-1",
  name: "Producto anterior",
  unitLabel: "unidad",
  unitPrice: 10,
  wholesalePrice: 9,
  wholesaleMinQty: 5,
  boxPrice: null,
  unitsPerBox: null,
  stockUnits: 20,
  imageAlt: "Producto anterior",
  imageUrl: "/old.webp",
  mode: "unit",
  quantity: 8,
};

test("reconcilia precio, stock, cantidad e imagen del carrito", () => {
  const [item] = reconcileCartItems([staleItem], [buildProduct()]);

  assert.equal(item.unitPrice, 25);
  assert.equal(item.wholesalePrice, 20);
  assert.equal(item.stockUnits, 3);
  assert.equal(item.quantity, 3);
  assert.equal(item.imageUrl, "/uploads/products/new.webp");
  assert.equal(item.name, "Producto actualizado");
});

test("retira del carrito productos agotados o invisibles", () => {
  assert.deepEqual(
    reconcileCartItems(
      [staleItem],
      [buildProduct({ isVisible: false, stockUnits: 0 })],
    ),
    [],
  );
});

test("retira productos que pierden la foto aunque el ERP los marque visibles y con stock", () => {
  assert.deepEqual(reconcileCartItems([staleItem], [buildProduct({ isVisible: true, stockUnits: 20, hasPhoto: false, imageUrl: null, primaryMedia: null })]), []);
  assert.deepEqual(reconcileCartItems([staleItem], []), []);
});
