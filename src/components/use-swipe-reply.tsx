import { useRef, type MouseEvent, type PointerEvent } from "react";
import { Reply } from "lucide-react";
import styles from "./swipe-reply.module.css";

const threshold = 56;

export function useSwipeReply(onReply?: () => void) {
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const dragged = useRef(false);

  function reset(element: HTMLElement) {
    start.current = null;
    element.style.removeProperty("--reply-offset");
    delete element.dataset.swiping;
  }

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    const target = event.target as Element;
    if (!event.isPrimary) return reset(event.currentTarget);
    dragged.current = false;
    const photo = target.closest("[data-reply-image]");
    if (event.button !== 0 || target.closest("a, input, textarea, select, audio, video, dialog, [role=dialog]") ||
        (!photo && (event.pointerType === "mouse" || target.closest("button, [role=button]")))) return;

    // Preserve normal text selection with a mouse and native taps on the photo.
    start.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    if (event.pointerType === "mouse") target.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const origin = start.current;
    if (!origin || event.pointerId !== origin.id) return;
    const dx = event.clientX - origin.x;
    const dy = Math.abs(event.clientY - origin.y);
    if (!dragged.current) {
      if (Math.max(Math.abs(dx), dy) < 9) return;
      if (dx < dy * 1.5 || dx <= 0) return reset(event.currentTarget);
      dragged.current = true;
    }
    const bubble = event.currentTarget;
    bubble.style.setProperty("--reply-offset", Math.min(72, Math.max(0, dx)) + "px");
    bubble.dataset.swiping = dx >= threshold && dx > dy ? "ready" : "moving";
  }

  function onPointerUp(event: PointerEvent<HTMLElement>) {
    const origin = start.current;
    if (!origin || origin.id !== event.pointerId) return;
    const dx = event.clientX - origin.x;
    reset(event.currentTarget);
    if (dragged.current && dx >= threshold && dx > Math.abs(event.clientY - origin.y)) onReply?.();
  }

  function cancel(event: PointerEvent<HTMLElement>) {
    if (start.current?.id === event.pointerId) reset(event.currentTarget);
  }

  function onClickCapture(event: MouseEvent<HTMLElement>) {
    // Some browsers synthesize a click after dragging over the image button.
    if (!dragged.current || event.detail === 0) return;
    dragged.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  return {
    className: onReply ? styles.bubble : "",
    handlers: onReply ? { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: cancel, onLostPointerCapture: cancel, onClickCapture } : {},
    indicator: onReply && <span aria-hidden="true" className={styles.indicator}><Reply size={19} /></span>,
  };
}
