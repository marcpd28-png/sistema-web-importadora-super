import { formatDistanceToNow } from "date-fns";
import { es } from "date-fns/locale";
import { Bot, MessageSquareText, PackageCheck, Store } from "lucide-react";
import type { ReactNode } from "react";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

function metric(label: string, value: number, icon: ReactNode) {
  return (
    <div style={{ minWidth: 160, flex: "1 1 160px", border: "1px solid var(--border-color)", borderRadius: 10, padding: "14px 16px", background: "var(--bg)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, color: "var(--text-muted)" }}>
        <span style={{ fontSize: 12 }}>{label}</span>{icon}
      </div>
      <strong style={{ display: "block", marginTop: 7, fontSize: 24 }}>{value}</strong>
    </div>
  );
}

export default async function WebAssistantActivityPage() {
  const [logs, sessions, productReplies] = await Promise.all([
    prisma.shopAssistantLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, sessionId: true, userMessage: true, finalReply: true, intent: true, productsCount: true, createdAt: true },
    }),
    prisma.shopAssistantLog.groupBy({ by: ["sessionId"], where: { sessionId: { not: null } } }),
    prisma.shopAssistantLog.count({ where: { productsCount: { gt: 0 } } }),
  ]);

  return (
    <div style={{ padding: 24, maxWidth: 1100, margin: "0 auto" }}>
      <div style={{ marginBottom: 24 }}>
        <p style={{ margin: "0 0 6px", color: "var(--primary)", fontSize: 12, fontWeight: 800, letterSpacing: ".08em", textTransform: "uppercase" }}>Canal propio</p>
        <h1 style={{ margin: "0 0 8px", fontSize: 24 }}>Asistente web</h1>
        <p style={{ margin: 0, color: "var(--text-muted)", maxWidth: 720 }}>
          Consultas iniciadas desde la tienda. Esta vista conecta la conversación web al Centro de Mensajes para que el equipo vea qué pidió cada cliente antes de continuar por WhatsApp.
        </p>
      </div>

      <section aria-label="Resumen del asistente web" style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 24 }}>
        {metric("Consultas recientes", logs.length, <MessageSquareText size={17} />)}
        {metric("Sesiones guardadas", sessions.length, <Store size={17} />)}
        {metric("Respuestas con productos", productReplies, <PackageCheck size={17} />)}
      </section>

      <section style={{ background: "var(--surface-bg)", border: "1px solid var(--border-color)", borderRadius: 10, padding: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
          <Bot size={19} color="var(--primary)" />
          <h2 style={{ margin: 0, fontSize: 17 }}>Conversaciones recientes</h2>
        </div>
        {logs.length === 0 ? (
          <p style={{ margin: 0, padding: "34px 0", color: "var(--text-muted)", textAlign: "center" }}>Aún no hay consultas del asistente web.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {logs.map((log) => (
              <article key={log.id} style={{ padding: 14, border: "1px solid var(--border-color)", borderRadius: 8, background: "var(--bg)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "baseline" }}>
                  <strong>Cliente web {log.sessionId ? `· sesión ${log.sessionId.slice(0, 8)}` : ""}</strong>
                  <time style={{ color: "var(--text-muted)", fontSize: 12 }} dateTime={log.createdAt.toISOString()}>
                    {formatDistanceToNow(log.createdAt, { addSuffix: true, locale: es })}
                  </time>
                </div>
                <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--text-muted)" }}>Cliente: {log.userMessage}</p>
                {log.finalReply && <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>IA: {log.finalReply}</p>}
                <p style={{ margin: "8px 0 0", color: "var(--text-muted)", fontSize: 12 }}>
                  {log.intent ? `Intención: ${log.intent}` : "Consulta general"} · {log.productsCount} producto{log.productsCount === 1 ? "" : "s"} encontrados
                </p>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
