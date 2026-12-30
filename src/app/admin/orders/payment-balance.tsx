import { AlertTriangle, Clock, ExternalLink } from "lucide-react";
import { proofLink } from "@/lib/astra-sales-links";
import { recognizedMethod } from "@/lib/payment-evidence";
import type { receiptBreakdown } from "@/lib/payment-balance";
import { formatCurrency } from "@/lib/utils";
import s from "./orders.module.css";

type Breakdown = ReturnType<typeof receiptBreakdown>;
type Attachment = Parameters<typeof proofLink>[0] & {
  id: string; kind: string; detectedMethod: string | null; receiptDetails?: unknown;
};
const money = (cents: number) => formatCurrency(cents / 100);

export function PaymentProofs({ proofs, entries, number }: {
  proofs: readonly Attachment[]; entries: Breakdown["entries"]; number: string;
}) {
  if (!proofs.length) return null;
  return <ol data-clarity-mask="true" className={s.proofs} aria-label={"Archivos del pedido " + number}>
    {proofs.map((proof, i) => {
      const entry = entries[i];
      const method = recognizedMethod(proof);
      const amount = entry.amountCents === null ? "Importe sin leer" : money(entry.amountCents);
      const operation = entry.operation ? "Operación leída · " + entry.operation : "Operación sin leer";
      const file = proof.kind === "PDF" ? "PDF" : "imagen";
      return <li key={proof.id}>
        <a href={proofLink(proof)} target="_blank" rel="noopener noreferrer"
          aria-label={[`Ver ${file} ${i + 1} del pedido ${number}`, amount, method, entry.bankLabel, operation].filter(Boolean).join(" · ")}>
          <b>{i + 1}</b>
          <div>
            <strong>{entry.amountCents === null ? "Ver " + file : amount}</strong>
            <small>{entry.warning ? "Observado · No suma" : method ? "Posible " + method : "No se identificó un comprobante"}</small>
            {entry.checked && <small>IA y OCR coinciden</small>}
            {entry.bankLabel && <small>{entry.bankLabel}</small>}
            <small>{operation}</small>
          </div>
          <ExternalLink size={14} aria-hidden />
        </a>
        {entry.duplicateOf && <small>Repite el n.º {entry.duplicateOf} · No suma</small>}
        {entry.warning && <small>{entry.warning}</small>}
        {!entry.warning && entry.needsReview && entry.operation && entry.amountCents !== null && <small>Revisar operación</small>}
      </li>;
    })}
  </ol>;
}

export function PaymentBalance({ balance, quotePending }: {
  balance: Breakdown["balance"]; quotePending?: boolean;
}) {
  if (!balance) return quotePending ? <small>Envío por cotizar</small> : null;
  if (balance.review) return <small>{quotePending ? "Envío por cotizar" : "Saldo por verificar"}</small>;
  const { detectedCents, differenceCents } = balance;
  return <div className={s.balance}>
    <small>En comprobantes <strong>{money(detectedCents)}</strong></small>
    {quotePending ? <small>Envío por cotizar</small> : differenceCents === 0 ?
      <b className={s.discrepancy}><Clock size={15} aria-hidden /> Verificar ingreso</b>
      : <b className={s.discrepancy}>
        <AlertTriangle size={15} aria-hidden />
        {differenceCents > 0 ? "Falta " : "Exceso "}{money(Math.abs(differenceCents))}
      </b>}
  </div>;
}
