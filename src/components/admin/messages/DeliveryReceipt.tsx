import { CheckCheck, Clock3 } from "lucide-react";

export function DeliveryReceipt({ status }: { status: string | null | undefined }) {
  if (status === "read") return <span aria-label="Leído por el cliente" className="message-receipt is-read" title="Leído por el cliente"><CheckCheck size={15} /></span>;
  if (status === "delivered") return <span aria-label="Entregado al cliente" className="message-receipt" title="Entregado al cliente"><CheckCheck size={15} /></span>;
  if (status === "sent") return <span aria-label="Enviado, lectura sin confirmar" className="message-receipt" title="Enviado, lectura sin confirmar"><CheckCheck size={15} /></span>;
  if (status === "accepted") return <span aria-label="Aceptado por el canal" className="message-receipt" title="Aceptado por el canal"><Clock3 size={14} /></span>;
  return null;
}
