"use client";

import Link from "next/link";
import { useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useUnreadCounts } from "@/components/admin/messages/use-unread-counts";

export function ReviewRefresh({ count, archived = false }: { count: number; archived?: boolean }) {
  const { paymentReviews } = useUnreadCounts();
  const router = useRouter();
  useEffect(() => {
    if (paymentReviews !== count) router.refresh();
  }, [count, paymentReviews, router]);
  useEffect(()=>{
    if(!count && !archived)return;
    // An existing proof may finish OCR without changing the number of orders.
    const refresh=()=>{if(!document.hidden)router.refresh()};
    const timer=setInterval(refresh,30000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",refresh)};
  },[count,router,archived]);
  return null;
}


// Keep the loaded depth in the URL so returning from an order restores the list.
export function OlderReviews({ href, className }: { href: string; className: string }) {
  const link = useRef<HTMLAnchorElement>(null);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    const target = link.current;
    if (!target || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(entries => {
      if (!active || !entries.some(entry => entry.isIntersecting)) return;
      active = false;
      observer.disconnect();
      startTransition(() => router.replace(href, { scroll: false }));
    }, { rootMargin: "0px 0px 320px 0px" });
    observer.observe(target);
    return () => { active = false; observer.disconnect(); };
  }, [href, router]);

  return <Link ref={link} className={className} href={href} scroll={false} replace
    prefetch={false} aria-live="polite" aria-busy={pending}>
    {pending ? "Cargando avisos…" : "Ver avisos más antiguos"}
  </Link>;
}
