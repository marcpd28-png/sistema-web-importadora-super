import { useMemo, useState } from "react";
import type { ChatMessage, Conversation } from "@/types/messages";
import { storedWebOrder, webMoney } from "@/lib/web-order";
import { WebOrderReceipt } from "@/components/catalog/web-order-receipt";
import { messageChannelLabel } from "@/lib/message-channel-label";
import { ProductContextCard } from "./ProductContextCard";

export function CustomerInfo({contact,channel,status,assignedUser}:{
  contact:{name:string;phone?:string|null;phoneNormalized?:string|null;tags:string[]};
  channel:string;status:string;assignedUser?:{name:string}|null;
}){
  return (
      <div className="panel-section">
        <h4 className="panel-section-title">Información del Cliente</h4>

        <div className="info-row">
          <span className="info-label">Cliente:</span>
          <span className="info-value">{contact.name}</span>
        </div>
        <div className="info-row">
          <span className="info-label">Teléfono:</span>
          <span className="info-value">{contact.phone || contact.phoneNormalized || 'No disponible'}</span>
        </div>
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
}

export function CustomerPanel({ conversation, messages, children }: Props) {
  const { contact, channel, status, assignedUser, productContext } = conversation;
  const orders = useMemo(() => {
    if (channel !== "WEB" || !messages) return [];
    return messages.filter(item => item.conversationId === conversation.id && item.senderType === "CUSTOMER" &&
      item.externalMessageId?.startsWith("shop:") && item.direction==="INBOUND").reverse().flatMap(item => {
      const order = storedWebOrder(item.metadata);
      return order ? [{...order,label:item.orderLabel}] : [];
    }).slice(0,3);
  }, [channel, conversation.id, messages]);
  const [note, setNote] = useState(() =>
    typeof window === "undefined" ? "" : localStorage.getItem(`customer_note_${contact.id}`) ?? ""
  );
  const [isSaving, setIsSaving] = useState(false);

  const handleSaveNote = () => {
    setIsSaving(true);
    localStorage.setItem(`customer_note_${contact.id}`, note);
    setTimeout(() => setIsSaving(false), 1000);
  };

  return (
    <div className="messages-customer-panel">
      {children}
      <CustomerInfo contact={contact} channel={channel} status={status} assignedUser={assignedUser}/>
      {productContext && (
        <div className="panel-section">
          <h4 className="panel-section-title">Producto Consultado</h4>
          <ProductContextCard product={productContext} />
        </div>
      )}

      <div className="panel-section">
        <h4 className="panel-section-title">Pedidos Recientes</h4>
        {orders.length ? orders.map(order => (
          <details key={order.number} className="web-recent-order">
            <summary>{order.number} · {webMoney(order.totalCents, order.currency)}
              {order.label && <div>{order.label}</div>}
            </summary>
            <WebOrderReceipt order={order} />
          </details>
        )) : <div style={{ fontSize: '13px', color: 'var(--text-muted)' }}>
          {channel === "WEB" ? "Sin pedidos en los mensajes cargados." : "No hay pedidos recientes."}
        </div>}
      </div>
      
      <div className="panel-section" style={{ borderBottom: 'none' }}>
        <h4 className="panel-section-title">Notas</h4>
        <textarea 
          value={note}
          onChange={(e) => setNote(e.target.value)}
          style={{ 
            width: '100%', 
            minHeight: '80px', 
            padding: '8px',
            fontSize: '13px',
            border: '1px solid var(--border-color)',
            borderRadius: '4px',
            background: 'var(--bg-alt)',
            marginBottom: '8px'
          }}
          placeholder="Añadir una nota interna..."
        />
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
            {isSaving ? "Guardado temporalmente..." : ""}
          </span>
          <button 
            className="button button-primary" 
            onClick={handleSaveNote}
            style={{ padding: '4px 12px', fontSize: '13px' }}
          >
            Guardar Nota
          </button>
        </div>
      </div>
    </div>
  );
}
