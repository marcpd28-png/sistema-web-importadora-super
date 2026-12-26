import { MessagesWorkspace } from "@/components/admin/messages/MessagesWorkspace";
import { MissedWebCalls } from "@/components/admin/messages/MissedWebCalls";
import callStyles from "@/components/admin/messages/MissedWebCalls.module.css";
import { canUseMessageCenter, requireAdvisor } from "@/lib/auth";
import { getAssignableAdvisors } from "@/lib/messages-service";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
export const metadata = { title: "Chat Web" };

export default async function AdvisorWebInboxPage({searchParams}:{searchParams:Promise<{chat?:string}>}) {
  const {chat}=await searchParams;
  const initialId=chat&&/^[\w-]{1,128}$/.test(chat)?chat:undefined;
  const session = await requireAdvisor();
  if (!canUseMessageCenter(session)) redirect("/asesor");
  const advisors = await getAssignableAdvisors();
  return (
    <div className="messages-inbox-page">
      <header className="messages-page-header">
        <div>
          <p className="eyebrow">Atención comercial</p>
          <h1>Chat Web</h1>
          <p>Solicitudes de la tienda y conversaciones asignadas a ti.</p>
        </div>
        <div className={callStyles.headerActions}>
          <span className="messages-live-indicator"><i aria-hidden="true" />Actualización activa</span>
          <MissedWebCalls href="/asesor/mensajes/web" />
        </div>
      </header>
      <div className="messages-inbox-workspace">
        <MessagesWorkspace initialId={initialId} key={initialId} initialChannel="WEB" advisorTargets={advisors} canManageBot={false}
          viewer={{ id: session.userId, name: session.name, isMessagingOwner: false }} />
      </div>
    </div>
  );
}
