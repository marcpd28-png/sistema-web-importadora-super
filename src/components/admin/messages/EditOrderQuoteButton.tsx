import { ChevronRight, FilePenLine } from "lucide-react";
import type { ChatMessage } from "@/types/messages";

type Props = {
  message: ChatMessage;
  orderNumber: string;
  onEditQuote?: (receiptId: string) => void;
};

export function EditOrderQuoteButton({ message, orderNumber, onEditQuote }: Props) {
  if (!onEditQuote || !message.canEditOrderQuote || message.status === "deleted" || message.status === "failed") {
    return null;
  }

  return (
    <button className="message-edit-quote" type="button" aria-haspopup="dialog"
      aria-label={`Editar cotización del pedido ${orderNumber}`} onClick={() => onEditQuote(message.id)}>
      <FilePenLine size={17} aria-hidden="true" />
      Editar cotización
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}
