import AstraWeb from "@/app/asistente/prueba-astra/chat";
import { MessagesWorkspace } from "@/components/admin/messages/MessagesWorkspace";
import { MissedWebCalls } from "@/components/admin/messages/MissedWebCalls";
import callStyles from "@/components/admin/messages/MissedWebCalls.module.css";
import { requireMessagingOwner } from "@/lib/auth";
import { getAssignableAdvisors } from "@/lib/messages-service";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const metadata = { title: "Chat Web" };

export default async function AdminWebInboxPage({searchParams}:{searchParams:Promise<{chat?:string;astra?:string}>}) {
  const {chat,astra}=await searchParams;
  const initialId=chat&&/^[\w-]{1,128}$/.test(chat)?chat:undefined;
  const session = await requireMessagingOwner();
  if (astra === "2" && !chat) return <AstraWeb />;
  const [advisors, total, productReplies] = await Promise.all([
    getAssignableAdvisors(),
    prisma.shopAssistantLog.count(),
    prisma.shopAssistantLog.count({ where: { productsCount: { gt: 0 } } }),
  ]);
  return (
    <div className="messages-inbox-page">
      <header className="messages-page-header">
        <div>
          <p className="eyebrow">Centro de Mensajes</p>
          <h1>Chat Web</h1>
          <p>Busca por nombre, celular o código. En Filtros puedes consultar los historiales anteriores.</p>
        </div>
        <div className={callStyles.headerActions}>
          <span className="messages-result-count">{total} consultas · {productReplies} con productos</span>
          <MissedWebCalls href="/admin/mensajes/web" />
        </div>
      </header>
      <div className="messages-inbox-workspace">
        <MessagesWorkspace initialId={initialId} key={initialId} initialChannel="WEB" advisorTargets={advisors}
          viewer={{ id: session.userId, name: session.name, isMessagingOwner: true }} />
      </div>
    </div>
  );
}
