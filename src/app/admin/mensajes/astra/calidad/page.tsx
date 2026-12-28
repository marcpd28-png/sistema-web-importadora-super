import { revalidatePath } from "next/cache";
import { requireMessagingOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { deliveryStage, qualityLabels } from "@/lib/astra-quality";
import { salesChat } from "@/lib/astra-sales-links";
import { SalesRefresh } from "../ventas/refresh";
import s from "./quality.module.css";
import { reviewCase } from "../aprendizaje/actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Monitor de calidad | Superbot" };
const path = "/admin/mensajes/astra/calidad";
const channels = {
  WHATSAPP: "WhatsApp",
  MESSENGER: "Messenger",
  WEB: "Chat web",
};
const date = new Intl.DateTimeFormat("es-PE", {
  timeZone: "America/Lima",
  dateStyle: "short",
  timeStyle: "short",
});
async function review(data: FormData) {
  "use server";
  await requireMessagingOwner();
  const id = String(data.get("id")),
    action = String(data.get("action"));
  if (!["resolved", "dismissed", "open"].includes(action)) return;
  const reopen = action === "open";
  await prisma.astraQuality.updateMany({
    where: {
      id,
      category: { not: null },
      reviewedAt: reopen ? { not: null } : null,
    },
    data: {
      outcome: reopen ? null : action,
      reviewedAt: reopen ? null : new Date(),
    },
  });
  revalidatePath(path);
}
type Filters = {
  canal?: string;
  tipo?: string;
  vista?: string;
  pagina?: string;
};
export default async function Quality({
  searchParams,
}: {
  searchParams: Promise<Filters>;
}) {
  await requireMessagingOwner();
  const p = await searchParams;
  const canal = Object.keys(channels).find((k) => k === p.canal) || "";
  const tipo = Object.keys(qualityLabels).find((k) => k === p.tipo) || "";
  const done = p.vista === "cerradas";
  const pagina = Math.min(
    10000,
    Math.max(1, Math.floor(Number(p.pagina) || 1)),
  );
  const url = (v: Filters) =>
    path +
    "?" +
    new URLSearchParams({
      canal,
      tipo,
      vista: done ? "cerradas" : "abiertas",
      ...v,
    });
  const now = +new Date();
  const base = {
    channel: canal || undefined,
    receivedAt: { gte: new Date(now - 30 * 86400000) },
  };
  const state = { ...base, reviewedAt: done ? { not: null } : null };
  const where = { ...state, category: tipo || { not: null } };
  const [beat, checked, missing, queue, totals, rows] = await Promise.all([
    prisma.astraDraftCursor.findUnique({ where: { channel: "quality" } }),
    prisma.astraQuality.count({
      where: { ...base, checkedAt: { not: null }, dueAt: null },
    }),
    prisma.astraQuality.count({ where: { ...base, outcome: "unavailable" } }),
    prisma.astraQuality.count({ where: { ...base, dueAt: { not: null } } }),
    prisma.astraQuality.groupBy({
      by: ["category"],
      where: { ...state, category: { not: null } },
      _count: true,
    }),
    prisma.astraQuality.findMany({
      where,
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      take: 21,
      skip: 20 * (pagina - 1),
    }),
  ]);
  const OR = rows.slice(0,20).map(({channel,conversationId,messageId})=>({channel,conversationId,messageId}));
  const select = {channel:true,conversationId:true,messageId:true,state:true} as const;
  const [drafts,attempts,sales] = OR.length ? await Promise.all([
    prisma.astraDraft.findMany({where:{OR},select}),
    prisma.astraDispatch.findMany({where:{OR},select}),
    prisma.astraCheckout.findMany({where:{OR},select:{channel:true,conversationId:true,messageId:true,status:true}}),
  ]) : [[],[],[]];
  const healthy = beat && now - +beat.since < 240000;
  return (
    <main className={s.board}>
      <SalesRefresh />
      <a href="/admin/mensajes/astra">← Centro de entrenamiento</a>
      <header>
        <h1>Monitor de calidad</h1>
        <span className={healthy ? s.live : s.warn}>
          {healthy ? "● Activo" : "Revisar conexión"} ·{" "}
          {beat ? date.format(beat.since) : "Esperando el primer análisis"}
        </span>
      </header>
      <p>
        Últimos 30 días · Hora de Lima · {checked} mensajes analizados · {queue}{" "}
        en espera · {missing} sin historial disponible
      </p>
      <nav>
        {Object.entries({ "": "Todos los canales", ...channels }).map(
          ([key, name]) => (
            <a
              key={key}
              aria-current={canal === key}
              href={url({ canal: key })}
            >
              {name}
            </a>
          ),
        )}
      </nav>
      <nav>
        <a aria-current={!done} href={url({ vista: "abiertas" })}>
          Pendientes
        </a>
        <a aria-current={done} href={url({ vista: "cerradas" })}>
          Revisadas
        </a>
      </nav>
      <div className={s.cards}>
        {Object.entries(qualityLabels).map(([key, name]) => (
          <a
            key={key}
            aria-current={tipo === key}
            href={url({ tipo: tipo === key ? "" : key })}
          >
            <strong>
              {totals.find((t) => t.category === key)?._count || 0}
            </strong>
            {name}
          </a>
        ))}
      </div>
      <p>
        Las alertas son indicios. Revisa el chat antes de intervenir. Una
        solicitud de compra sin respuesta se señala tras 15 minutos y una
        consulta comercial tras 30. Las cotizaciones sin cierre se revisan
        al cumplirse una hora desde la consulta. Las alertas se conservan
        aunque el chat se atienda después.
      </p>
      {tipo && <a href={url({ tipo: "" })}>Ver todos los motivos ×</a>}
      {!rows.length && <article>Sin alertas en esta vista.</article>}
      {rows.slice(0, 20).map((row) => {
        const chat = salesChat(row);
        const same = (r:typeof OR[number]) => r.channel===row.channel && r.conversationId===row.conversationId &&
          r.messageId===row.messageId;
        return (
          <article key={row.id}>
            <header>
              <b>{qualityLabels[row.category as keyof typeof qualityLabels]}</b>
              <small>
                {channels[row.channel as keyof typeof channels]} ·{" "}
                {date.format(row.receivedAt)}
              </small>
            </header>
            <p>{row.reason}</p>
            <small>{deliveryStage(drafts.find(same)?.state,attempts.find(same)?.state,sales.find(same)?.status)}</small>
            <form action={review}>
              <input type="hidden" name="id" value={row.id} />
              <a href={chat.href} target="_blank" rel="noopener noreferrer">
                Abrir chat ↗
              </a>
              <button formAction={reviewCase} name="recover" value="1">Revisar producto en aprendizaje</button>
              {done ? (
                <>
                  <span>
                    {row.outcome === "resolved" ? "Resuelta" : "Falsa alarma"}
                  </span>
                  <button name="action" value="open">
                    Reabrir
                  </button>
                </>
              ) : (
                <>
                  <button name="action" value="resolved">
                    Marcar resuelta
                  </button>
                  <button name="action" value="dismissed">
                    Falsa alarma
                  </button>
                </>
              )}
            </form>
          </article>
        );
      })}
      <nav>
        {pagina > 1 && (
          <a href={url({ pagina: String(pagina - 1) })}>← Anterior</a>
        )}
        {rows.length > 20 && (
          <a href={url({ pagina: String(pagina + 1) })}>Siguiente →</a>
        )}
      </nav>
    </main>
  );
}
