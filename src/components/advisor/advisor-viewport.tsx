"use client";
import { useEffect } from "react";

export function AdvisorViewport() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      // Preserve zoom for people enlarging a message to read it.
      if (viewport.scale === 1) document.documentElement.style.setProperty("--advisor-visual-height", `${viewport.height}px`);
    };
    update();
    viewport.addEventListener("resize", update);
    return () => {
      viewport.removeEventListener("resize", update);
      document.documentElement.style.removeProperty("--advisor-visual-height");
    };
  }, []);
  return null;
}
