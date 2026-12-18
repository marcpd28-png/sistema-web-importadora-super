import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { CatalogProduct } from "@/lib/store-types";
import { HeroCarousel } from "./hero-carousel";
import { HeroProductCarousel } from "./hero-product-carousel";
import { HeroCarouselControls } from "./hero-carousel-controls";

function product(index: number): CatalogProduct {
  return {
    id: String(index), code: `P-${index}`, slug: `product-${index}`, name: `Producto ${index}`,
    description: null, technicalSpecs: null, brand: null, category: null, categoryId: null,
    imageUrl: `/uploads/product-${index}.jpg`, sourceImageUrl: null, localImageUrl: null,
    media: [], primaryMedia: null, unitLabel: "unidad", unitPrice: 10, wholesalePrice: null,
    wholesaleMinQty: 3, boxPrice: null, unitsPerBox: null, stockUnits: 10,
    isVisible: true, isFeatured: false, syncEnabled: false, hasPhoto: true,
    lastSyncedAt: null, updatedAt: "2026-09-21T00:00:00.000Z",
  };
}

// Captured before extracting the controls (bf1e33b9a): includes markup, labels and image priorities.
const baselineHashes: Record<string, string> = {
  "images-0": "346b1676728e4ba6ecd9ebd2df9c5206f017a886bb1fe8c3849a8446b9b8e609",
  "products-0": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "images-1": "5583971a2252c0875788c0d818cfd4e12fff4c90b91ebba262e3835db0beaf8b",
  "products-1": "a69f5b7f653bab265623c46fd3c9d1dac12af03d31c48797676a82a08ddb2b20",
  "images-3": "0a6eb3e777b3cb17d413178b70fc0310729d90f77f748693cd3bb7f807b3b0b8",
  "products-3": "ee46e695425e5ca8830cf4fe646baf0a9b0a56c38c22c1ae377f2284fd79da2b",
};

test("carousel controls retain callbacks, target indices and active dot", () => {
  const calls: (string | number)[] = [];
  const controls = HeroCarouselControls({
    dotKeys: ["first", "second", "third"],
    activeIndex: 1,
    onPrevious: () => calls.push("previous"),
    onNext: () => calls.push("next"),
    onSelect: (index) => calls.push(index),
  });
  assert.ok(controls);
  const [previous, next, dots] = controls.props.children;
  previous.props.onClick();
  next.props.onClick();
  dots.props.children[2].props.onClick();
  dots.props.children[0].props.onClick();
  assert.deepEqual(calls, ["previous", "next", 2, 0]);
  assert.equal(dots.props.children[1].props.className, "is-active");
  assert.equal(dots.props.children[0].props.className, "");
});

for (const count of [0, 1, 3]) {
  test(`hero slides preserve initial markup for ${count} images`, () => {
    const slides = Array.from({ length: count }, (_, index) => ({
      imageUrl: `/uploads/slide-${index}.jpg`, title: `Slide ${index}`, text: null,
    }));
    const markup = renderToStaticMarkup(<HeroCarousel slides={slides} intervalSeconds={0} />);
    assert.equal((markup.match(/<article/g) ?? []).length, count);
    assert.equal((markup.match(/<button/g) ?? []).length, count > 1 ? count + 2 : 0);
    assert.equal(createHash("sha256").update(markup).digest("hex"), baselineHashes[`images-${count}`]);
  });

  test(`product slides preserve grouping and initial markup for ${count} products`, () => {
    const products = Array.from({ length: count }, (_, index) => product(index));
    const markup = renderToStaticMarkup(<HeroProductCarousel products={products} intervalSeconds={0} />);
    const slideCount = Math.ceil(count / 2);
    assert.equal((markup.match(/<article/g) ?? []).length, slideCount);
    assert.equal((markup.match(/<button/g) ?? []).length, slideCount > 1 ? slideCount + 2 : 0);
    assert.equal(createHash("sha256").update(markup).digest("hex"), baselineHashes[`products-${count}`]);
  });
}
