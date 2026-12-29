import { Gift, Truck } from "lucide-react";
import { shalomFreeFromCents, shalomTransferCents } from "@/lib/delivery-quote";
import { webMoney } from "@/lib/web-order";
import s from "./delivery.module.css";

export function ShalomTransfer({ subtotal, fee, confirmed = false }: {
  subtotal: number;
  fee: number;
  confirmed?: boolean;
}) {
  const free = fee === 0;
  const Icon = free ? Gift : Truck;
  return (
    <div className={s.transfer} data-free={free} aria-live="polite" aria-atomic="true">
      <div className={s.transferLine}>
        <span><Icon size={17} aria-hidden /> Almacén → Shalom</span>
        {free ? <span><s>S/ {shalomTransferCents / 100}</s> <b>GRATIS</b></span> : <b>+ S/ {fee / 100}</b>}
      </div>
      <p>{free ? `¡Ahorras S/ ${shalomTransferCents / 100} por comprar desde S/ ${shalomFreeFromCents / 100}!`
        : confirmed ? "📦 Tu total ya incluye el traslado a la agencia."
        : `Te faltan ${webMoney(shalomFreeFromCents - subtotal, "S/")} para el traslado gratis.`}</p>
    </div>
  );
}
