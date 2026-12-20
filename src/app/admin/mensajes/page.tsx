import { WhatsAppUsage } from "@/components/admin/messages/WhatsAppUsage";
export const dynamic = "force-dynamic";
import { MessagesWorkspace } from "@/components/admin/messages/MessagesWorkspace";
import { requireMessagingOwner } from "@/lib/auth";
import { getAssignableAdvisors } from "@/lib/messages-service";

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ chat?: string }> }) {
  const param = (await searchParams).chat;
  const chat = param && /^WEB-[0-9A-F]{10}$/.test(param) ? param : undefined;
  const [session, advisors] = await Promise.all([requireMessagingOwner(), getAssignableAdvisors()]);
  return (
    <div className="messages-inbox-page">
      <WhatsAppUsage />
      <div className="messages-inbox-workspace">
        <MessagesWorkspace
          key={chat}
          initialChannel={chat ? "WEB" : ""}
          initialSearch={chat}
          advisorTargets={advisors}
          viewer={{ id: session.userId, name: session.name, isMessagingOwner: true }}
        />
      </div>
    </div>
  );
}
