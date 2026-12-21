import { salesLessons } from "@/lib/astra-coaching";
import { inactiveCodes, reviewPrices } from "@/lib/astra-eligibility";
import Link from "next/link";
import { salesChat } from "@/lib/astra-sales-links";
import { salesAttention } from "@/lib/astra-attention";

export async function SalesAttention({ channel }: { channel: string }) {
  const [data, lessons] = await Promise.all([salesAttention(channel), salesLessons(channel)]);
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
