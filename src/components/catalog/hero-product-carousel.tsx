"use client";

import { useMemo } from "react";
import { HeroCarouselControls } from "@/components/catalog/hero-carousel-controls";
import Link from "next/link";
import { getSafeMediaUrl, getOptimizedImageUrl } from "@/lib/media-url";
import { getPublicProductName } from "@/lib/product-name";
import type { CatalogProduct } from "@/lib/store";
import { useHorizontalCarousel } from "@/components/catalog/use-horizontal-carousel";

type HeroProductCarouselProps = {
  products: CatalogProduct[];
  intervalSeconds: number;
};

function chunkProducts(products: CatalogProduct[], size: number) {
  const chunks: CatalogProduct[][] = [];

  for (let index = 0; index < products.length; index += size) {
    chunks.push(products.slice(index, index + size));
  }

  return chunks;
}

export function HeroProductCarousel({ products, intervalSeconds }: HeroProductCarouselProps) {
  const slides = useMemo(() => chunkProducts(products, 2).filter((group) => group.length), [products]);
  const { activeIndex, goToNext, goToPrevious, handleScroll, scrollToIndex, viewportRef } =
    useHorizontalCarousel({ itemCount: slides.length, intervalSeconds });

  if (!slides.length) {
    return null;
  }

  return (
    <div className="hero-product-carousel" onScroll={handleScroll} ref={viewportRef}>
      {slides.map((slide, index) => (
        <article
          className={`hero-product-carousel-slide ${index === activeIndex ? "is-active" : ""}`}
          key={`hero-product-slide-${index}`}
        >
          {slide.map((product) => {
            const mediaUrl = getSafeMediaUrl(product.primaryMedia?.url ?? product.imageUrl);

            if (!mediaUrl) {
              return null;
            }

            return (
              <Link
                aria-label={getPublicProductName(product.name)}
                className="hero-product-carousel-item"
                href={`/producto/${product.slug}`}
                key={product.id}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  alt={getPublicProductName(product.name)}
                  decoding="async"
                  fetchPriority={index === 0 ? "high" : "auto"}
                  loading={index === 0 ? "eager" : "lazy"}
                  referrerPolicy="no-referrer"
                  src={getOptimizedImageUrl(mediaUrl, 640) ?? mediaUrl}
                />
              </Link>
            );
          })}
        </article>
      ))}

      <HeroCarouselControls
        activeIndex={activeIndex}
        dotKeys={slides.map((_, index) => `hero-product-dot-${index}`)}
        onNext={goToNext}
        onPrevious={goToPrevious}
        onSelect={scrollToIndex}
      />
    </div>
  );
}
