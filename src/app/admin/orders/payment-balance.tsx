import { AlertTriangle } from "lucide-react";
import { receiptBalance } from "@/lib/payment-balance";
import { formatCurrency } from "@/lib/utils";
import s from "./orders.module.css";

export function PaymentBalance({ total, proofs, quotePending }: {
  total: number;
  proofs: readonly { receiptDetails: unknown }[];
  quotePending?: boolean;
}) {
  if (quotePending) return <small>Envío por cotizar</small>;
  const balance = receiptBalance(Math.round(total * 100), proofs);
  if (!balance) return null;
  if (balance.review) return <small>{proofs.length > 1 ? "Revisar importes" : "Importe por verificar"}</small>;
  const { detectedCents, differenceCents, repeated } = balance;
  return (
    <div className={s.balance}>
      <small>Detectado {formatCurrency(detectedCents / 100)}</small>
      {differenceCents !== 0 && <b className={s.discrepancy}>
        <AlertTriangle size={15} aria-hidden />
        {differenceCents > 0 ? "Falta " : "Exceso "}{formatCurrency(Math.abs(differenceCents) / 100)}
      </b>}
      {repeated && <small>Operación repetida · Contada una vez</small>}
    </div>
  );
}
