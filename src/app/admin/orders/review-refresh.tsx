"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useUnreadCounts } from "@/components/admin/messages/use-unread-counts";

export function ReviewRefresh({ count }: { count: number }) {
  const { paymentReviews } = useUnreadCounts();
  const router = useRouter();
  useEffect(() => {
    if (paymentReviews !== count) router.refresh();
  }, [count, paymentReviews, router]);
  useEffect(()=>{
    if(!count)return;
    // An existing proof may finish OCR without changing the number of orders.
    const refresh=()=>{if(!document.hidden)router.refresh()};
    const timer=setInterval(refresh,30000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{clearInterval(timer);document.removeEventListener("visibilitychange",refresh)};
  },[count,router]);
  return null;
}
