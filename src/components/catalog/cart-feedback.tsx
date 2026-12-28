"use client";

import { CheckCircle2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export const CART_FEEDBACK_EVENT = "store-cart:added";
const CART_DISMISS_EVENT = "store-cart:dismiss";

type CartFeedbackDetail = {
  productName: string;
  quantity: number;
};

export function announceCartAddition(detail: CartFeedbackDetail) {
  window.dispatchEvent(new CustomEvent<CartFeedbackDetail>(CART_FEEDBACK_EVENT, { detail }));
}

export function dismissCartFeedback() {
  window.dispatchEvent(new Event(CART_DISMISS_EVENT));
}

export function CartFeedback() {
  const [message, setMessage] = useState<CartFeedbackDetail | null>(null);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    const show = (event: Event) => {
      const detail = (event as CustomEvent<CartFeedbackDetail>).detail;
      if (!detail?.productName) return;
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      setMessage(detail);
      timeoutRef.current = window.setTimeout(() => setMessage(null), 3600);
    };
    const dismiss = () => {
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
      setMessage(null);
    };
    window.addEventListener(CART_FEEDBACK_EVENT, show);
    window.addEventListener(CART_DISMISS_EVENT, dismiss);
    return () => {
      window.removeEventListener(CART_FEEDBACK_EVENT, show);
      window.removeEventListener(CART_DISMISS_EVENT, dismiss);
      if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    };
  }, []);

  if (!message) return null;

  return (
    <div className="store-cart-feedback" aria-live="polite" role="status">
      <CheckCircle2 aria-hidden="true" size={20} />
      <span><strong>Producto agregado correctamente</strong><small>{message.quantity > 1 ? `${message.quantity} unidades de ` : ""}{message.productName} ya está en tu carrito.</small></span>
    </div>
  );
}
