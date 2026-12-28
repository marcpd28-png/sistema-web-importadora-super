import { redirect } from "next/navigation";
import {AdvisorTools} from "@/components/admin/messages/AdvisorTools";
import { canUseMessageCenter, requireAdvisor } from "@/lib/auth";
import { AdvisorMessageChannelNav } from "@/components/advisor/advisor-message-channel-nav";
import "../../admin/mensajes/messages.css";
import "../../admin/mensajes/messages-compact.css";
import "../../admin/mensajes/desk.css";
import "../../admin/mensajes/mobile-inbox.css";
import { MobileInboxSurface } from "@/components/admin/messages/MobileInboxSurface";
import { inboxDraftScope } from "@/lib/inbox-draft-scope";

export default async function AdvisorMessagesLayout({ children }: { children: React.ReactNode }) {
  const session = await requireAdvisor();

  if (!canUseMessageCenter(session)) {
    redirect("/asesor");
  }

  const draftScope = await inboxDraftScope();
  return (
    <MobileInboxSurface base="/asesor/mensajes" draftScope={draftScope} key={draftScope}>
      <div className="messages-app-shell">
        <div className="messages-app-content">
          <AdvisorMessageChannelNav />
          <AdvisorTools />
          {children}
        </div>
      </div>
    </MobileInboxSurface>
  );
}
