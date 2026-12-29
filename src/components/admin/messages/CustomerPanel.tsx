import { webDisplayName } from "@/lib/web-contact";
import { DeskTabs } from "./DeskControls";
import { useMemo } from "react";
import { CrmDesk, PrivateNote } from "./CrmDesk";
import type { ChatMessage, Conversation } from "@/types/messages";
import { storedWebOrder, webMoney } from "@/lib/web-order";
import { WebOrderReceipt } from "@/components/catalog/web-order-receipt";
import { messageChannelLabel } from "@/lib/message-channel-label";
import { ProductContextCard } from "./ProductContextCard";
import { CustomerEditor } from "./CustomerEditor";
import { EditOrderQuoteButton } from "./EditOrderQuoteButton";

export function CustomerInfo({contact,channel,status,assignedUser}:{
  contact:{name:string;phone?:string|null;phoneNormalized?:string|null;location?:string|null;tags:string[]};
  channel:string;status:string;assignedUser?:{name:string}|null;
}){
  return (
      <div className="panel-section">
        <h4 className="panel-section-title">Información del Cliente</h4>

        <div className="info-row">
          <span className="info-label">Cliente:</span>
          <span className="info-value">{channel === "WEB" ? webDisplayName(contact.name) : contact.name}</span>
        </div>
        <div className="info-row">
          <span className="info-label">Teléfono:</span>
          <span className="info-value">{contact.phone || contact.phoneNormalized || 'No disponible'}</span>
        </div>
        {contact.location && <div className="info-row">
          <span className="info-label">Distrito o provincia</span>
          <span className="info-value">{contact.location}</span>
        </div>}
        <div className="info-row">
          <span className="info-label">Canal:</span>
          <span className="info-value">{messageChannelLabel(channel)}</span>
        </div>
        <div className="info-row">
          <span className="info-label">Estado:</span>
          <span className="info-value">{status.replace('_', ' ')}</span>
        </div>
        <div className="info-row">
          <span className="info-label">Asesor:</span>
          <span className="info-value">{assignedUser?.name || 'Sin asignar'}</span>
        </div>

        {contact.tags.length > 0 && (
          <div className="tags-list">
            {contact.tags.map(tag => (
              <span key={tag} className="tag">{tag}</span>
            ))}
          </div>
        )}
      </div>

  );
}

interface Props {
  children?: React.ReactNode;
  conversation: Conversation;
  messages?: ChatMessage[];
  onEditQuote?: (receiptId: string) => void;
}

export function CustomerPanel({ conversation, messages, children, onEditQuote }: Props) {
  const { contact, channel, status, assignedUser, productContext } = conversation;
  const orders = useMemo(() => {
    if (channel !== "WEB" || !messages) return [];
    return messages.filter(item => item.conversationId === conversation.id && item.senderType === "CUSTOMER" &&
      item.externalMessageId?.startsWith("shop:") && item.direction==="INBOUND").reverse().flatMap(item => {
      const order = storedWebOrder(item.metadata);
      return order ? [{ order, message: item }] : [];
    }).slice(0,3);
  }, [channel, conversation.id, messages]);
  const chat={channel,conversationId:conversation.id};
  return (
    <div className="messages-customer-panel">
      <DeskTabs products={children} customer={<>
      <CustomerInfo contact={contact} channel={channel} status={status} assignedUser={assignedUser}/>
      <CustomerEditor key={conversation.id} conversationId={conversation.id} name={channel === "WEB" ? webDisplayName(contact.name) : contact.name} tags={contact.tags} />
      {productContext && (
        <div className="panel-section">
          <h4 className="panel-section-title">Producto Consultado</h4>
          <ProductContextCard product={productContext} />
        </div>
      )}

      {(channel==="WEB"||channel==="WHATSAPP")&&<PrivateNote chat={chat} contactId={contact.id}/>}
      </>} sale={
      <div className="panel-section">
        <h4 className="panel-section-title">Pedidos y posventa</h4>
        {(channel==="WEB"||channel==="WHATSAPP")&&<CrmDesk chat={chat}/>}
        {orders.map(({ order, message }) => (
          <div key={message.id} className="web-recent-order">
            <details>
              <summary>{order.number} · {webMoney(order.totalCents, order.currency)}
                {message.orderLabel && <div>{message.orderLabel}</div>}
              </summary>
              <WebOrderReceipt order={order} />
            </details>
            <EditOrderQuoteButton message={message} orderNumber={order.number} onEditQuote={onEditQuote} />
          </div>
        ))}
      </div>
      }/>
    </div>
  );
}
