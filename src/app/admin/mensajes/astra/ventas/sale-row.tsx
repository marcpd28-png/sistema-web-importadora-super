import Link from "next/link";
import Image from "next/image";
import { ExternalLink, FileText, MessageSquare } from "lucide-react";
import { SaleShareButton } from "@/components/admin/messages/SaleShare";
import { attributionLabels, type salesReport } from "@/lib/astra-sales-report";
import { proofLink, salesChat } from "@/lib/astra-sales-links";
import { methodKey, methodLabels, paymentEvidence, recognizedMethod } from "@/lib/payment-evidence";
import { webDisplayName } from "@/lib/web-contact";
import o from "@/app/admin/orders/orders.module.css";
import s from "./sales.module.css";

type Report = Awaited<ReturnType<typeof salesReport>>;
export const date = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima", dateStyle: "short", timeStyle: "short",
});
export const currency = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" });

export function Proof({ proof, index }: { proof: Report["unattached"][number]; index: number }) {
  const href = proofLink(proof);
  const pdf = proof.kind === "PDF";
  return <a className={s.proof} href={href} target="_blank" rel="noreferrer">
    {pdf ? <FileText size={24} aria-hidden /> :
      <Image unoptimized src={href} width={36} height={44} loading="lazy" alt="" />}
    <div>
      {recognizedMethod(proof) || (pdf ? "PDF" : "Imagen")} · {index + 1}
      <small>{date.format(proof.receivedAt)}</small>
    </div>
    <ExternalLink size={14} aria-hidden />
  </a>;
}

export function SaleRow({ row, checkouts }: { row: Report["rows"][number]; checkouts: Report["checkouts"] }) {
  const sale = row.astraSale;
  const chat = salesChat(sale);
  const detail = "/admin/orders/" + row.id;
  const { paid, canShare } = row;
  const review = row.status === "PENDING" && !!sale.paymentReportedAt;
  const status = paid ? "Pagado" : row.status === "CANCELED" ? "Cancelado" : row.status === "FAILED" ? "Fallido"
    : review ? "Por verificar" : row.status === "PENDING" ? "Pendiente" : "En revisión";
  const evidence = paymentEvidence(sale);
  const method = paid ? methodKey(row.paymentMethod) : evidence.key;
  const delivery = checkouts.find(c => c.id === sale.receiptId);
  const notice = checkouts.find(c => c.id === "shop-status-paid-" + row.id || c.id === "shop-status-cancel-" + row.id);
  return <tr data-clarity-mask="true">
    <td className={o.number}>
      <Link href={detail}>{row.orderNumber || "Ver pedido"}</Link>
      <small>{date.format(paid ? sale.confirmedAt! : row.createdAt)}</small>
      <b className={s.status} data-paid={paid} data-review={review}>{status}</b>
    </td>
    <td className={o.customer}>
      <strong>{webDisplayName(row.customerName) || "Cliente"}</strong>
      <small>{sale.referralId ? "Messenger → Web" : chat.name}{row.customerPhone && " · " + row.customerPhone}</small>
      {paid && <small>{attributionLabels[sale.attribution as keyof typeof attributionLabels] ?? "Sin atribución"}</small>}
      {delivery && delivery.status !== "accepted" && <small>Revisar entrega del QR</small>}
      {notice && notice.status !== "accepted" && <small>Revisar aviso al cliente</small>}
    </td>
    <td className={o.amount}>
      <strong>{currency.format(Number(row.total))}</strong>
      {(paid || review || sale.proofs.length > 0) &&
        <span className={o.method} data-method={method}>{paid && method === "unknown" ? row.paymentMethod : (paid ? methodLabels[method] : evidence.label)}</span>}
      {!paid && review && (evidence.key === "conflict" || evidence.key === "unknown") && <small>{evidence.detail}</small>}
      {sale.handoff?.kind === "pickup_shipping" && <small>{sale.handoff.closedAt
        ? "Flete aparte · " + currency.format((sale.handoff.shippingCents ?? 0) / 100) : "Cambio a envío · Falta cotizar"}</small>}
      {sale.handoff?.kind === "shipping" && !sale.handoff.closedAt && row.status === "PENDING" &&
        <small>Solo productos · Falta cotizar envío</small>}
    </td>
    <td className={o.evidence}>
      {sale.proofs.length ? <div className={s.proofs}>
        <Proof proof={sale.proofs[0]} index={0} />
        {sale.proofs.length > 1 && <details>
          <summary>Ver {sale.proofs.length - 1} más</summary>
          {sale.proofs.slice(1).map((p,i) => <Proof key={p.id} proof={p} index={i+1} />)}
        </details>}
      </div> : <small>{sale.paymentReportedAt ? "Aviso por chat" : "Sin adjuntos"}</small>}
    </td>
    <td className={o.actions}>
      <div className={s.buttons}>
        <Link className={o.chat} href={chat.href}><MessageSquare size={16} aria-hidden /> Chat</Link>
        {canShare ? <SaleShareButton id={row.id} orderNumber={row.orderNumber!} /> :
          <Link className={o.open} href={detail}>{review ? "Verificar abono" : "Ver pedido"}</Link>}
      </div>
    </td>
  </tr>;
}
