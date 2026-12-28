"use client";

import { Minus, Plus } from "lucide-react";
import { useCartStore, type CartItem } from "./cart-store";
import styles from "./cart-unit-stepper.module.css";

type Props = {
  item: CartItem;
  disabled?: boolean;
  canIncrease: boolean;
  onIncrease: () => void;
  onDecrease: () => void;
};

export function CartUnitStepper({ item, disabled, canIncrease, onIncrease, onDecrease }: Props) {
  function decrease() {
    const cart = useCartStore.getState();
    const current = cart.items.find(line => line.key === item.key);
    if (!current || current.mode !== "unit") return;
    cart.setQuantity(current.key, current.quantity - 1);
    onDecrease();
  }

  return <div className={styles.stepper} role="group" aria-label={`Cantidad de ${item.code} en el carrito`}>
    <button type="button" aria-label={`Reducir cantidad de ${item.code}`} disabled={disabled}
      title={item.quantity === 1 ? "Quitar del carrito" : "Restar una unidad"} onClick={decrease}>
      <Minus size={18} aria-hidden="true" />
    </button>
    <strong aria-live="polite" aria-atomic="true">{item.quantity}</strong>
    <button type="button" aria-label={`Aumentar cantidad de ${item.code}`} disabled={disabled || !canIncrease}
      title={canIncrease ? "Sumar una unidad" : "Máximo disponible"} onClick={onIncrease}>
      <Plus size={18} aria-hidden="true" />
    </button>
  </div>;
}
