import { redirect } from "next/navigation";
import {AdvisorTools} from "@/components/admin/messages/AdvisorTools";
import { canUseMessageCenter, requireAdvisor } from "@/lib/auth";
import { AdvisorMessageChannelNav } from "@/components/advisor/advisor-message-channel-nav";
import "../../admin/mensajes/messages.css";
import "../../admin/mensajes/messages-compact.css";
import "../../admin/mensajes/desk.css";

export default async function AdvisorMessagesLayout({ children }: { children: React.ReactNode }) {
  const session = await requireAdvisor();

  if (!canUseMessageCenter(session)) {
    redirect("/asesor");
  }

  return (
    <div className="messages-app-shell">
      <div className="messages-app-content">
        <AdvisorMessageChannelNav />
        <AdvisorTools/>
        {children}
      </div>
    </div>
  );
}
