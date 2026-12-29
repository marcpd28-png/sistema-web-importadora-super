import { Metadata } from "next";
import {AdvisorTools} from "@/components/admin/messages/AdvisorTools";
import { requireMessagingOwner } from "@/lib/auth";
import { MessagesSidebar } from "@/components/admin/messages/layout/MessagesSidebar";
import "./messages.css";
import "./messages-compact.css";
import "./desk.css";
import "./mobile-inbox.css";
import { MobileInboxSurface } from "@/components/admin/messages/MobileInboxSurface";
import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { DeskPanelPreferences } from "@/components/admin/messages/DeskControls";
import { isDeskPanelCollapsed } from "@/lib/desk-panel-preference";

export const metadata: Metadata = {
  title: "Plataforma Conversacional | Importadora Super",
  description: "Bandeja y controles de Super Bot",
};

export default async function MensajesSaaSLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireMessagingOwner();
  const [draftScope, collapsed] = await Promise.all([inboxDraftScope(), isDeskPanelCollapsed(session.userId)]);

  return (
    <MobileInboxSurface base="/admin/mensajes" draftScope={draftScope} key={draftScope}>
      <div className="messages-app-shell">
        <MessagesSidebar />
        <div className="messages-app-content">
          <AdvisorTools admin />
          <DeskPanelPreferences viewerId={session.userId} initiallyCollapsed={collapsed}>
            {children}
          </DeskPanelPreferences>
        </div>
      </div>
    </MobileInboxSurface>
  );
}
