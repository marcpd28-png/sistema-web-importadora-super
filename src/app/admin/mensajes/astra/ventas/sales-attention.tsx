import Link from "next/link";
import { salesChat } from "@/lib/astra-sales-links";
import { salesAttention } from "@/lib/astra-attention";

export async function SalesAttention({ channel }: { channel: string }) {
  const data = await salesAttention(channel);
  return (
    <section style={{ marginBlock: 16 }}>
      <h2>Atención comercial</h2>
      {data.open > 0 && (
        <aside style={{ marginTop: 12 }}>
          <strong>{data.open} solicitudes por atender</strong>
          <small>Se muestran primero las más antiguas, hasta 12. Abre cada chat para cotizar.</small>
          <nav>
            {data.tasks.map((t) => (
              <Link key={t.id} href={salesChat(t).href}>
                {t.kind === "carton" ? "Cajón" : "Envío · " + t.sale?.order.orderNumber} · {salesChat(t).label}{" "}
                ↗
              </Link>
            ))}
          </nav>
        </aside>
      )}
      <p>
        Últimas 24 horas · <strong>{data.quoted}</strong> chats con precios enviados por Astra ·{" "}
        <strong>{data.orders}</strong> con pedido posterior · <strong>{data.paid}</strong> con pago confirmado ·{" "}
        <strong>{data.assisted}</strong> con intervención del equipo en el pedido.
      </p>
      <small>
        Cada chat se cuenta una vez por canal. Las ventas del catálogo que cambian de canal se detallan en la
        tabla de pedidos. Mensajes marcados para revisión durante las últimas 24 horas · {data.reviews}
      </small>
      {!!data.follow.length && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ cursor: "pointer" }}>
            Revisar conversaciones con precio y sin pedido posterior
          </summary>
          <small>
            Hasta ocho chats con más de 30 minutos desde la última cotización. Revisa el contexto y la vigencia
            del chat antes de responder.
          </small>
          <nav>
            {data.follow.map((t) => (
              <Link key={t.channel + t.conversationId} href={salesChat(t).href}>
                {salesChat(t).label} ↗
              </Link>
            ))}
          </nav>
        </details>
      )}
    </section>
  );
}
