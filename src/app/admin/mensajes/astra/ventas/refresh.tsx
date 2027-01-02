"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function SalesRefresh() {
  const router = useRouter();
  useEffect(() => {
    // Older links opened the files section at the bottom of the orders list.
    const url = new URL(window.location.href);
    if (url.hash === "#archivos" && !url.searchParams.has("vista")) {
      url.searchParams.set("vista", "archivos");
      router.replace("?" + url.searchParams + url.hash);
    }
    const refresh = () => {
      if (!document.hidden) router.refresh();
    };
    const timer = window.setInterval(refresh, 20000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [router]);
  return null;
}
