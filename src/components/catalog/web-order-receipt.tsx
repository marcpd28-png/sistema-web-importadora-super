import { ShoppingBag } from "lucide-react";
import { courierPickupLabel, limaAddress, shalomAddress, webMoney, type WebOrder } from "@/lib/web-order";
import { ShalomTransfer } from "./entrega/ShalomTransfer";
import { storePickup } from "@/lib/delivery-quote";
import styles from "./web-order-receipt.module.css";

export function WebOrderReceipt({ order }: { order: WebOrder }) {
  const money = (n: number) => webMoney(n, order.currency);
  return (
    <section className={styles.receipt} aria-label={"Pedido " + order.number}>
      <div className={styles.title}><ShoppingBag size={18} /> Pedido {order.number}</div>
      {order.items.map(line => (
        <div key={line.code + ":" + line.mode} className={styles.line}>
          <small>{line.code}{line.wholesale && " · Mayorista"}{line.mode === "box" && " · Caja de " + line.unitsPerBox + " unid."}</small>
          <strong>{line.name}</strong>
          <div className={styles.row}>
            <span>{line.quantity} {line.mode === "box" ? (line.quantity === 1 ? "caja" : "cajas") : "unid."} × {money(line.priceCents)}</span>
            <b>{money(line.lineCents)}</b>
          </div>
        </div>
      ))}
      <div className={styles.summary}>
        {order.shalom ? <>
          <b>{shalomAddress(order.shalom)}</b>
          <span>{order.shalom.recipient} · {order.shalom.phone}</span>
          {order.shalom.dniLast4 && <span>DNI ••••{order.shalom.dniLast4}</span>}
          <div className={styles.row}><span>Productos</span><span>{money(order.subtotalCents)}</span></div>
          {order.shalomTransfer && <ShalomTransfer subtotal={order.subtotalCents} fee={order.shippingCents} confirmed />}
          <small>🚚 Pagas el flete a Shalom al recoger.</small>
          {order.shippingCents > 0 && <small>El PDF cotiza solo los productos.</small>}
          <div className={styles.row}><strong>Total a Super</strong><strong>{money(order.totalCents)}</strong></div>
        </> : <>
        {order.lima && <>
          <strong>{limaAddress(order.lima)}</strong>
          <span>{order.lima.recipient} · {order.lima.phone}</span>
          {order.dispatchDay && <small>Salida prevista · {order.dispatchDay}</small>}
        </>}
        {order.delivery === "pickup" && <a className={styles.map} href={storePickup.map} target="_blank" rel="noreferrer">
          {storePickup.address} · Ver mapa ↗
        </a>}
        <div className={styles.row}><span>Subtotal</span><span>{money(order.subtotalCents)}</span></div>
        <div className={styles.row}>
          {order.shippingPending ? <><span>Envío</span><b>Por cotizar</b></> : order.delivery === "delivery" ? <><span>{order.shippingPending===false?"Envío cotizado":"Envío estimado"}</span><span>{money(order.shippingCents)}</span></> :
            <><span>{order.pickupByCourier ? courierPickupLabel : "Recojo en tienda"}</span><span>Gratis</span></>}
        </div>
        {order.shippingPending ? <small>Una asesora te dará el total con envío en este chat. Espera la cotización antes de pagar.</small> : <div className={styles.row}><strong>{order.delivery === "pickup" || order.shippingPending===false ? "Total" : "Total estimado"}</strong><strong>{money(order.totalCents)}</strong></div>}
        {order.lima && order.shippingCents > 0 && <small>El PDF cotiza solo los productos. El total de este pedido ya incluye el envío.</small>}
        </>}
      </div>
      {order.note && <div className={styles.note}><b>Nota del cliente</b><div>{order.note}</div></div>}
      {!order.shippingPending && !order.shalom && !order.lima && order.delivery !== "pickup" && <small>Si ya pagaste, escribe «Ya pagué {order.number}» en este chat para avisar al equipo.</small>}
    </section>
  );
}
