import Link from "next/link";
import { requireMessagingOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { attributionLabels, salesReport } from "@/lib/astra-sales-report";
import { creditConfig } from "@/lib/astra-credit";
import s from "./sales.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ventas de Astra" };
const periods = { hoy: "Hoy", "7": "7 días", "30": "30 días", todas: "Desde el inicio" };
const date = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" });
const currency = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" });

export default async function Sales({ searchParams }: {
  searchParams: Promise<{ periodo?: string; grupo?: string; pagina?: string }>;
}) {
  await requireMessagingOwner();
  const q = await searchParams;
  const period = q.periodo && Object.hasOwn(periods, q.periodo) ? q.periodo : "todas";
  const group = q.grupo === "pending" || (q.grupo && Object.hasOwn(attributionLabels, q.grupo)) ? q.grupo : "";
  const result = await salesReport(prisma, period, Number(q.pagina ?? 1), group);
  const receivers = creditConfig();
  const href = (which: string, page = 1) => "?periodo=" + period + "&grupo=" + which + "&pagina=" + page;
  return <main className={s.board}>
    <nav><Link href="/admin/mensajes/astra">← Astra</Link><Link href="/admin/orders">Pedidos y pagos</Link>
      <Link href="/admin/orders?status=REVIEW">Abonos por verificar</Link></nav>
    <h1>Ventas de Astra</h1>
    <p>Los cierres se cuentan por fecha de confirmación del abono, en hora de Lima. Se excluyen órdenes de prueba y canceladas.</p>
    <nav>{["hoy", "7", "30", "todas"].map(key => <Link key={key} aria-current={key === period ? "page" : undefined}
      href={"?periodo=" + key}>{periods[key as keyof typeof periods]}</Link>)}</nav>
    <aside>
      <strong>Confirmación de abonos</strong>
      <div>{(["YAPE", "PLIN", "TRANSFERENCIA"] as const).map((method, index) => {
        const configured = receivers?.some(r => !r.method || r.method === method);
        return <span key={method}>{index > 0 && " · "}{["Yape","Plin","Transferencias"][index]}{configured
          ? " con receptor configurado" : " con revisión manual"}</span>;
      })}</div>
      {receivers ? "Solo un abono verificado para el número y total exactos del pedido permite un cierre automático."
        : "Sin conexión automática a la cuenta receptora. Verifica el movimiento en la app y regístralo en Pedidos y pagos."}
      {" "}Una captura o un mensaje del cliente por sí solos no confirman el pago.
    </aside>
    <div className={s.cards}>
      {result.stats.map(row => <Link key={row.key} href={href(row.key)} aria-current={group === row.key ? "page" : undefined}>
        {row.label}<strong>{row.count}</strong><span>{currency.format(row.amount)}</span></Link>)}
      <Link href={href("pending")} aria-current={group === "pending" ? "page" : undefined}>Pendientes de pago<strong>{result.waiting}</strong>
        <span>De {result.received} pedidos nuevos</span></Link>
    </div>
    <p>Astra sola exige una oferta o un catálogo previo de Astra, ninguna intervención del equipo y confirmación automática
      de la cuenta receptora. La segunda categoría separa las ventas en las que el equipo solo verificó el abono.</p>
    <section><div className={s.top}><h2>Pedidos vinculados · {result.total}</h2><Link href={href("")}>Ver todos</Link></div>
      <p>Incluye solicitudes registradas desde la activación del seguimiento y pagos confirmados durante el periodo.</p>
      {result.total === 0 ? <p>Sin pedidos para esta selección.</p> : <div className={s.scroll}><table>
        <thead><tr><th>Pedido</th><th>Conversación</th><th>Total</th><th>Pago</th><th>Resultado</th></tr></thead>
        <tbody>{result.rows.map(row => {
          const sale = row.astraSale!;
          const code = "WEB-" + sale.conversationId.slice(4, 14).toUpperCase();
          const paid = !!sale.confirmedAt && ["PAID","SHIPPED","DELIVERED"].includes(row.status);
          return <tr key={row.id}>
            <td><Link href={"/admin/orders/" + row.id}>{row.orderNumber}</Link><small>{date.format(row.createdAt)}</small></td>
            <td><Link href={"/admin/mensajes?chat=" + code}>{code}</Link><small>{sale.referralId ? "Messenger → Web" : "Web"}</small></td>
            <td>{currency.format(Number(row.total))}</td>
            <td>{row.status === "CANCELED" ? "Cancelado" : paid ? row.paymentMethod : row.status === "PENDING" ? "Pendiente" : "En revisión"}
              {sale.confirmedAt && <small>{date.format(sale.confirmedAt)}</small>}</td>
            <td>{paid ? attributionLabels[sale.attribution as keyof typeof attributionLabels] ?? "Sin atribución" : "Sin cierre"}</td>
          </tr>;
        })}</tbody></table></div>}
      {result.pages > 1 && <nav>{result.current > 1 && <Link href={href(group, result.current - 1)}>Anterior</Link>}
        <span>{result.current} / {result.pages}</span>
        {result.current < result.pages && <Link href={href(group, result.current + 1)}>Siguiente</Link>}</nav>}
    </section>
  </main>;
}
