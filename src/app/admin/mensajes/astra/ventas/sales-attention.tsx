import { salesLessons } from "@/lib/astra-coaching";
import { inactiveCodes, reviewPrices } from "@/lib/astra-eligibility";
import Link from "next/link";
import { salesChat } from "@/lib/astra-sales-links";
import { salesAttention, salesBacklog } from "@/lib/astra-attention";

export async function SalesAttention({ channel }: { channel: string }) {
  const [data, lessons, backlog] = await Promise.all([salesAttention(channel), salesLessons(channel),salesBacklog(channel)]);
  return (
    <section style={{ marginBlock: 16 }}>
      <h2>Atención comercial</h2>
      <aside>
        <strong>Seguimiento de los últimos 30 días</strong>
        <p>{backlog.pending} pedidos pendientes · {backlog.freight} con envío por cotizar · {backlog.checks} con aviso o comprobante · {backlog.proofs} comprobantes sin pedido vinculado.</p>
        <details>
          <summary style={{cursor:"pointer"}}>{backlog.stages.length} chats con cotización directa sin pedido posterior registrado</summary>
          <p>Último paso de Superbot hace al menos 30 minutos. Revisa las respuestas posteriores antes de contactar al cliente.</p>
          <nav>{backlog.stages.map(t=><Link key={t.channel+t.conversationId} href={salesChat(t).href}>
            {t.kind==="select"?"Elegir modelo":t.kind==="summary"?"Revisar resumen":"Indicar cantidad"} · {salesChat(t).label} ↗
          </Link>)}</nav>
        </details>
        <details>
          <summary style={{cursor:"pointer"}}>{backlog.review.length} chats con consultas marcadas para revisión</summary>
          <nav>{backlog.review.map(t=><Link key={t.channel+t.conversationId} href={salesChat(t).href}>{salesChat(t).label} ↗</Link>)}</nav>
        </details>
      </aside>
      {data.open > 0 && (
        <aside style={{ marginTop: 12 }}>
          <strong>{data.open} solicitudes por atender</strong>
          <small>Se muestran primero las más antiguas, hasta 50. Abre cada chat para cotizar.</small>
          <nav>
            {data.tasks.map((t) => (
              <Link key={t.id} href={salesChat(t).href}>
                {t.kind==="pickup_shipping"?"Recojo → envío · "+t.destination+" · "+(t.sale?.order.orderNumber||"Confirmar pedido"):t.kind==="technical" ? "Consulta técnica" : t.kind === "carton" ? "Cajón" : "Envío · " + t.sale?.order.orderNumber} · {salesChat(t).label}{" "}
                ↗
              </Link>
            ))}
          </nav>
        </aside>
      )}
      <p>
        Últimas 24 horas · <strong>{data.quoted}</strong> chats con precios enviados por Superbot ·{" "}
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
            {data.waiting} chats con precio y sin pedido posterior
          </summary>
          <small>
            Hasta ocho chats con más de 30 minutos desde la última cotización. Revisa el contexto y la vigencia
            del chat antes de responder.
          </small>
          <nav>
            {data.follow.map((t) => (
              <Link key={t.channel + t.conversationId} href={salesChat(t).href}>
                {t.step} · {salesChat(t).label} ↗
              </Link>
            ))}
          </nav>
        </details>
      )}
      <details style={{ marginTop: 12 }}>
        <summary style={{ cursor: "pointer" }}>Control de catálogo y aprendizaje de las asesoras</summary>
        <p>
          Astra excluye los códigos inactivos {inactiveCodes.join(", ")} de sus cotizaciones. Requieren revisión
          de precio si figuran a S/ 1 o menos {reviewPrices.join(", ")}.
        </p>
        {channel === "MESSENGER" ? (
          <small>Los ejemplos de atención se extraen de los mensajes locales de WhatsApp y web.</small>
        ) : (
          <>
            <small>
              Últimos 30 días · Hasta 3.000 intercambios locales de{" "}
              {channel === "WEB" ? "web" : channel === "WHATSAPP" ? "WhatsApp" : "WhatsApp y web"}. La cifra
              indica en cuántos chats el cliente aportó el dato solicitado en la hora siguiente. Las preguntas
              se agrupan por intención.
            </small>
            {lessons.length === 0 && <p>Sin ejemplos suficientes en esta ventana.</p>}
            {lessons.slice(0, 6).map((step) => (
              <p key={step.topic + "-" + step.action}>
                <strong>
                  Consulta de{" "}
                  {step.topic === "catalogo" ? "catálogo" : step.topic === "envio" ? "envío" : step.topic}
                </strong>{" "}
                · Preguntar por {step.action} · {step.continued} de {step.chats} chats con respuesta útil ·{" "}
                <Link href={salesChat(step.example).href}>Ver ejemplo ↗</Link>
              </p>
            ))}
            <small>
              En WhatsApp, Astra puede priorizar una pregunta verificada cuando al menos tres chats aportaron el
              dato y representan la mitad o más de los casos. Los precios siempre salen del catálogo.
            </small>
          </>
        )}
      </details>
    </section>
  );
}
