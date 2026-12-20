import { WhatsAppUsage } from "@/components/admin/messages/WhatsAppUsage";
import { MessagesWorkspace } from "@/components/admin/messages/MessagesWorkspace";
import { requireMessagingOwner } from "@/lib/auth";
import { getAssignableAdvisors } from "@/lib/messages-service";

export const dynamic = "force-dynamic";

export default async function WhatsAppInboxPage({searchParams}:{searchParams:Promise<{chat?:string}>}) {
  const {chat}=await searchParams;
  const initialId=chat && /^[A-Za-z0-9_-]{1,120}$/.test(chat) ? chat : undefined;
  const session = await requireMessagingOwner();
  const advisors = await getAssignableAdvisors();
  return (
    <div className="messages-inbox-page">
      <WhatsAppUsage />
      <div className="messages-inbox-workspace">
        <MessagesWorkspace
          initialChannel="WHATSAPP" key={initialId} initialId={initialId}
          advisorTargets={advisors}
          canManageBot={false}
          viewer={{ id: session.userId, name: session.name, isMessagingOwner: true }}
        />
      </div>
    </div>
  );
}
