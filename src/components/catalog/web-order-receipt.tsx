import { ShoppingBag } from "lucide-react";
import { webMoney, type WebOrder } from "@/lib/web-order";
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
        <div className={styles.row}><span>Subtotal</span><span>{money(order.subtotalCents)}</span></div>
        <div className={styles.row}>
          {order.shippingPending ? <><span>Envío</span><b>Por cotizar</b></> : order.delivery === "delivery" ? <><span>{order.shippingPending===false?"Envío cotizado":"Envío estimado"}</span><span>{money(order.shippingCents)}</span></> :
            <><span>Recojo en tienda</span><span>Gratis</span></>}
        </div>
        {order.shippingPending ? <small>Una asesora te dará el total con envío en este chat. Espera la cotización antes de pagar.</small> : <div className={styles.row}><strong>{order.delivery === "pickup" || order.shippingPending===false ? "Total" : "Total estimado"}</strong><strong>{money(order.totalCents)}</strong></div>}
      </div>
      {order.note && <div className={styles.note}><b>Nota del cliente</b><div>{order.note}</div></div>}
      {!order.shippingPending && <small>Si ya pagaste, escribe «Ya pagué {order.number}» en este chat para avisar al equipo.</small>}
    </section>
  );
}
