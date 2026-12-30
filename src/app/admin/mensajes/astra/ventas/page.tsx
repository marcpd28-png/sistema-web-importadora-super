import { SaleShareButton } from "@/components/admin/messages/SaleShare";
import {SalesAttention} from "./sales-attention";
import Link from "next/link";
import { requireMessagingOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { attributionLabels, salesReport } from "@/lib/astra-sales-report";
import { creditConfig } from "@/lib/astra-credit";
import { salesChat, proofLink } from "@/lib/astra-sales-links";
import {paymentEvidence} from "@/lib/payment-evidence";
import { SalesRefresh } from "./refresh";
import s from "./sales.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ventas de Astra" };
const periods = { hoy: "Hoy", "7": "7 días", "30": "30 días", todas: "Desde el inicio" };
const date = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  dateStyle: "short",
  timeStyle: "short",
});
const currency = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" });

export default async function Sales({
  searchParams,
}: {
  searchParams: Promise<{ periodo?: string; grupo?: string; pagina?: string; canal?: string; archivos?: string }>;
}) {
  await requireMessagingOwner();
  const q = await searchParams;
  const period = q.periodo && Object.hasOwn(periods, q.periodo) ? q.periodo : "todas";
  const group =
    (q.grupo && ["pending", "review", "paid"].includes(q.grupo)) ||
    (q.grupo && Object.hasOwn(attributionLabels, q.grupo))
      ? q.grupo
      : "";
  const channels = { WEB: "Web", MESSENGER: "Messenger", WHATSAPP: "WhatsApp" };
  const channel = q.canal && Object.hasOwn(channels, q.canal) ? q.canal : "";
  const result = await salesReport(prisma, period, Number(q.pagina ?? 1), group, new Date(), channel, Number(q.archivos ?? 1));
  const receivers = creditConfig();
  const href = (which: string, page = 1) =>
    "?periodo=" + period + "&canal=" + channel + "&grupo=" + which + "&pagina=" + page;
  const filesHref = (page: number) => href(group, result.current) + "&archivos=" + page + "#archivos";
  return (
    <main className={s.board}>
      <nav>
        <Link href="/admin/mensajes/astra">← Astra</Link>
        <Link href="/admin/orders">Pedidos y pagos</Link>
        <Link href="/admin/orders?status=REVIEW">Abonos por verificar</Link>
      </nav>
      <SalesRefresh />
      <h1>Canal de ventas</h1>
      <nav aria-label="Canal">
        <Link href={"?periodo=" + period + "&grupo=" + group} aria-current={!channel ? "page" : undefined}>
          Todos los canales
        </Link>
        {Object.entries(channels).map(([key, label]) => (
          <Link
            key={key}
            href={"?periodo=" + period + "&grupo=" + group + "&canal=" + key}
            aria-current={channel === key ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      <p>
        Los cierres se cuentan por fecha de confirmación del abono, en hora de Lima. Se excluyen órdenes de prueba
        y canceladas.
      </p>
      <nav>
        {["hoy", "7", "30", "todas"].map((key) => (
          <Link
            key={key}
            aria-current={key === period ? "page" : undefined}
            href={"?periodo=" + key + "&canal=" + channel + "&grupo=" + group}
          >
            {periods[key as keyof typeof periods]}
          </Link>
        ))}
      </nav>
      <SalesAttention channel={channel} />
      <div className={s.metrics}>
        <Link href={href("paid")}>
          <span>Ventas cobradas</span>
          <strong>{result.closed}</strong>
          {currency.format(result.amount)}
        </Link>
        <Link href={href("review")}>
          <span>Abonos por verificar</span>
          <strong>{result.reviews}</strong>Revisar avisos y adjuntos ↗
        </Link>
        <Link href={href("pending")}>
          <span>Pedidos pendientes</span>
          <strong>{result.waiting}</strong>De {result.received} pedidos nuevos
        </Link>
      </div>
      {result.unattached.length > 0 && (
        <section id="archivos">
          <h2>Archivos sin pedido · {result.fileCount}</h2>
          <p>Pide el número de pedido en el chat. Estos archivos no se suman a las ventas.</p>
          {result.unattached.map((p) => (
            <p key={p.id}>
              {date.format(p.receivedAt)} · <Link href={salesChat(p).href}>{salesChat(p).label} ↗</Link>
              {" · "}
              <a href={proofLink(p)} target="_blank" rel="noopener noreferrer">
                Ver archivo ↗ {p.detectedMethod && " · Posible "+p.detectedMethod}
              </a>
            </p>
          ))}
          {result.filePages > 1 && <nav aria-label="Páginas de archivos sin pedido">
            {result.currentFilePage > 1 && <Link href={filesHref(result.currentFilePage - 1)}>Anterior</Link>}
            <span>{result.currentFilePage} de {result.filePages}</span>
            {result.currentFilePage < result.filePages && <Link href={filesHref(result.currentFilePage + 1)}>Siguiente</Link>}
          </nav>}
        </section>
      )}
      <section>
        <div className={s.top}>
          <h2>
            {group === "review" ? "Abonos por verificar" : "Pedidos vinculados"} · {result.total}
          </h2>
          <Link href={href("")}>Ver todos</Link>
        </div>
        <p>
          Abre el chat para consultar el mensaje original. Verifica el ingreso en la cuenta antes de registrar un
          pago.
        </p>
        {result.total === 0 ? (
          <p>Sin pedidos para esta selección.</p>
        ) : (
          <div className={s.scroll}>
            <table>
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Conversación</th>
                  <th>Comprobantes</th>
                  <th>Total</th>
                  <th>Pago</th>
                  <th>Resultado</th>
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => {
                  const sale = row.astraSale!;
                  const chat = salesChat(sale);
                  const delivery = result.checkouts.find((c) => c.id === sale.receiptId);
                  const notice = result.checkouts.find(
                    (c) => c.id === "shop-status-paid-" + row.id || c.id === "shop-status-cancel-" + row.id,
                  );
                  const paid = !!sale.confirmedAt && ["PAID", "SHIPPED", "DELIVERED"].includes(row.status);
                  return (
                    <tr key={row.id}>
                      <td>
                        <Link href={"/admin/orders/" + row.id}>{row.orderNumber}</Link>
                        <small>{date.format(row.createdAt)}</small>
                        {paid && <SaleShareButton id={row.id} />}
                      </td>
                      <td>
                        <Link href={chat.href}>{chat.label} ↗</Link>
                        <small>
                          {row.customerName.slice(0, 36)}
                          {sale.referralId ? " · Messenger → Web" : ""}
                        </small>
                        {delivery && delivery.status !== "accepted" && <small>Revisar entrega del QR</small>}
                        {notice && notice.status !== "accepted" && <small>Revisar aviso al cliente</small>}
                      </td>
                      <td>
                        {sale.proofs.length
                          ? sale.proofs.map((p, i) => (
                              <div key={p.id}>
                                <a href={proofLink(p)} rel="noopener noreferrer" target="_blank">
                                  {p.kind === "PDF" ? "PDF" : "Imagen"} {i + 1} ↗
                                </a>
                                <small>{date.format(p.receivedAt)}{p.detectedMethod && " · Posible "+p.detectedMethod}</small>
                              </div>
                            ))
                          : sale.paymentReportedAt
                            ? "Aviso por chat"
                            : "—"}
                      </td>
                      <td>{currency.format(Number(row.total))}
                        {sale.handoff?.kind==="pickup_shipping"&&<small>{sale.handoff.closedAt?"Flete cotizado aparte · S/ "+((sale.handoff.shippingCents??0)/100).toFixed(2):"Marcó recojo · Cotizar envío"}</small>}
                        {sale.handoff?.kind==="shipping" && !sale.handoff.closedAt && row.status==="PENDING" && <small>Solo productos · Falta cotizar envío</small>}</td>
                      <td>
                        {row.status === "CANCELED" ? (
                          "Cancelado"
                        ) : paid ? (
                          row.paymentMethod
                        ) : row.status === "PENDING" ? (
                          sale.paymentReportedAt ? (
                            <Link href={"/admin/orders/" + row.id}>{paymentEvidence(sale).label} · Verificar abono →</Link>
                          ) : (
                            "Pendiente"
                          )
                        ) : (
                          "En revisión"
                        )}
                        {sale.confirmedAt && <small>{date.format(sale.confirmedAt)}</small>}
                      </td>
                      <td>
                        {paid
                          ? (attributionLabels[sale.attribution as keyof typeof attributionLabels] ??
                            "Sin atribución")
                          : "Sin cierre"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {result.pages > 1 && (
          <nav>
            {result.current > 1 && <Link href={href(group, result.current - 1)}>Anterior</Link>}
            <span>
              {result.current} / {result.pages}
            </span>
            {result.current < result.pages && <Link href={href(group, result.current + 1)}>Siguiente</Link>}
          </nav>
        )}
      </section>
      <aside>
        <strong>Confirmación de abonos</strong>
        <div>
          {(["YAPE", "PLIN", "TRANSFERENCIA"] as const).map((method, index) => {
            const configured = receivers?.some((r) => !r.method || r.method === method);
            return (
              <span key={method}>
                {index > 0 && " · "}
                {["Yape", "Plin", "Transferencias"][index]}
                {configured ? " con receptor configurado" : " con revisión manual"}
              </span>
            );
          })}
        </div>
        {receivers
          ? "Solo un abono verificado para el número y total exactos del pedido permite un cierre automático."
          : "Sin conexión automática a la cuenta receptora. Verifica el movimiento en la app y regístralo en Pedidos y pagos."}{" "}
        Una captura o un mensaje del cliente por sí solos no confirman el pago.
      </aside>
      <div className={s.cards}>
        {result.stats.map((row) => (
          <Link key={row.key} href={href(row.key)} aria-current={group === row.key ? "page" : undefined}>
            {row.label}
            <strong>{row.count}</strong>
            <span>{currency.format(row.amount)}</span>
          </Link>
        ))}
      </div>
      <p>
        Astra sola exige una oferta o un catálogo previo de Astra, ninguna intervención del equipo y confirmación
        automática de la cuenta receptora. La segunda categoría separa las ventas en las que el equipo solo
        verificó el abono.
      </p>
    </main>
  );
}
