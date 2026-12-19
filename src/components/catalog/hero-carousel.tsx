"use client";

import { HeroCarouselControls } from "@/components/catalog/hero-carousel-controls";
import { getOptimizedImageUrl } from "@/lib/media-url";
import type { HeroSlideView } from "@/lib/store";
import { useHorizontalCarousel } from "@/components/catalog/use-horizontal-carousel";

type HeroCarouselProps = {
  slides: HeroSlideView[];
  intervalSeconds: number;
};

export function HeroCarousel({ slides, intervalSeconds }: HeroCarouselProps) {
  const { activeIndex, goToNext, goToPrevious, handleScroll, scrollToIndex, viewportRef } =
    useHorizontalCarousel({ itemCount: slides.length, intervalSeconds });

  return (
    <div className="hero-carousel" onScroll={handleScroll} ref={viewportRef}>
      {slides.map((slide, index) => (
        <article
          className={`hero-carousel-slide ${index === activeIndex ? "is-active" : ""}`}
          key={`${slide.imageUrl}-${index}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            alt={slide.title ?? `Slide ${index + 1}`}
            decoding="async"
            fetchPriority={index === 0 ? "high" : "auto"}
            loading={index === 0 ? "eager" : "lazy"}
            referrerPolicy="no-referrer"
            src={getOptimizedImageUrl(slide.imageUrl, 1200) ?? slide.imageUrl}
          />
        </article>
      ))}

      <HeroCarouselControls
        activeIndex={activeIndex}
        dotKeys={slides.map((slide, index) => `${slide.imageUrl}-dot-${index}`)}
        onNext={goToNext}
        onPrevious={goToPrevious}
        onSelect={scrollToIndex}
      />
    </div>
  );
}
