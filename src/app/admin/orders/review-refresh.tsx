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
  return null;
}
