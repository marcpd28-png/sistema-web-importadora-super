import { MessagesWorkspace } from "@/components/admin/messages/MessagesWorkspace";
import { requireMessagingOwner } from "@/lib/auth";
import { getAssignableAdvisors } from "@/lib/messages-service";

export const dynamic = "force-dynamic";

export default async function WhatsAppInboxPage() {
  const session = await requireMessagingOwner();
  const advisors = await getAssignableAdvisors();
  const from = process.env.YCLOUD_WHATSAPP_FROM?.trim();
  const configured = from && process.env.YCLOUD_WEBHOOK_SECRET?.trim() && process.env.YCLOUD_API_KEY?.trim();

  return (
    <div className="messages-inbox-page">
      <header className="messages-page-header">
        <div>
          <p className="eyebrow">Centro de mensajes</p>
          <h1>WhatsApp oficial</h1>
          <p>{configured ? `Super Importaciones · ${from} · YCloud` : "Falta completar la configuración de YCloud."}</p>
        </div>
      </header>
      <div className="messages-inbox-workspace">
        <MessagesWorkspace
          initialChannel="WHATSAPP"
          advisorTargets={advisors}
          canManageBot={false}
          viewer={{ id: session.userId, name: session.name, isMessagingOwner: true }}
        />
      </div>
    </div>
  );
}
