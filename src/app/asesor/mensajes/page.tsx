import { WhatsAppUsage } from "@/components/admin/messages/WhatsAppUsage";
import { MessagesWorkspace } from "@/components/admin/messages/MessagesWorkspace";
import { canUseMessageCenter, requireAdvisor } from "@/lib/auth";
import { getAssignableAdvisors } from "@/lib/messages-service";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function AdvisorInboxPage({searchParams}:{searchParams:Promise<{chat?:string}>}) {
  const {chat}=await searchParams;
  const initialId=chat&&/^[\w-]{1,128}$/.test(chat)?chat:undefined;
  const session = await requireAdvisor();
  if (!canUseMessageCenter(session)) redirect("/asesor");
  const advisors = await getAssignableAdvisors();

  return (
    <div className="messages-inbox-page">
      <WhatsAppUsage />
      <div className="messages-inbox-workspace"><MessagesWorkspace
        initialChannel="WHATSAPP"
        initialId={initialId} key={initialId}
        conversationApiBase="/api/asesor/mensajes/whatsapp/conversations"
        advisorTargets={advisors}
        canManageBot={false}
        uploadEndpoint="/api/asesor/mensajes/uploads"
        viewer={{ id: session.userId, name: session.name, isMessagingOwner: false }}
      /></div>
    </div>
  );
}
