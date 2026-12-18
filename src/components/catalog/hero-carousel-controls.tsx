"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

type HeroCarouselControlsProps = {
  dotKeys: string[];
  activeIndex: number;
  onPrevious: () => void;
  onNext: () => void;
  onSelect: (index: number) => void;
};

export function HeroCarouselControls({
  dotKeys,
  activeIndex,
  onPrevious,
  onNext,
  onSelect,
}: HeroCarouselControlsProps) {
  if (dotKeys.length <= 1) {
    return null;
  }

  return (
    <>
      <button
        aria-label="Slide anterior"
        className="hero-carousel-nav hero-carousel-nav-prev"
        onClick={onPrevious}
        type="button"
      >
        <ChevronLeft size={20} />
      </button>

      <button
        aria-label="Siguiente slide"
        className="hero-carousel-nav hero-carousel-nav-next"
        onClick={onNext}
        type="button"
      >
        <ChevronRight size={20} />
      </button>

      <div className="hero-carousel-dots">
        {dotKeys.map((key, index) => (
          <button
            aria-label={`Ir al slide ${index + 1}`}
            className={index === activeIndex ? "is-active" : ""}
            key={key}
            onClick={() => onSelect(index)}
            type="button"
          />
        ))}
      </div>
    </>
  );
}
