import {QuickBook} from "@/app/asistente/prueba-astra/quick-book";
import Link from "next/link";
import AstraWeb, { canTestAstra } from "@/app/asistente/prueba-astra/chat";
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
          <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
            <h1>Chat Web</h1>
            {canTestAstra(session) && <Link href="/admin/mensajes/web?astra=2" prefetch={false}
              title="Conversación de prueba privada" style={{display:"inline-flex",alignItems:"center",minHeight:38,padding:"6px 12px",borderRadius:20,background:"#007660",color:"white",fontSize:13,fontWeight:600,textDecoration:"none"}}>
              ASTRA 2.0 · Probar
            </Link>}
            {canTestAstra(session) && <QuickBook/>}
          </div>
          <p>Busca al visitante por código de chat, nombre o celular. Cada sesión conserva su historial.</p>
        </div>
        <div className={callStyles.headerActions}>
          <span className="messages-result-count">{total} consultas · {productReplies} con productos</span>
          <MissedWebCalls href="/admin/mensajes/web" />
        </div>
      </header>
      <div className="messages-inbox-workspace">
        <MessagesWorkspace initialId={initialId} key={initialId} initialChannel="WEB" advisorTargets={advisors}
          viewer={{ id: session.userId, name: session.name, isMessagingOwner: true, webReplies: canTestAstra(session) }} />
      </div>
    </div>
  );
}
