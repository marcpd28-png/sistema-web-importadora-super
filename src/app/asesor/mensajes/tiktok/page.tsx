import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { canUseMessageCenter, requireAdvisor } from "@/lib/auth";
import { getLinkedTikTokChat } from "@/lib/social-advisor-queue";
import { redirect } from "next/navigation";
import { SocialInbox } from "@/components/admin/messages/SocialInbox";

export const dynamic = "force-dynamic";

export default async function AdvisorTikTokPage({ searchParams }: { searchParams: Promise<{ chat?: string }> }) {
  const session = await requireAdvisor();
  if (!canUseMessageCenter(session)) redirect("/asesor");
  const { chat } = await searchParams;
  const [draftScope, initialChat] = await Promise.all([inboxDraftScope(), getLinkedTikTokChat(chat, session.userId)]);
  if (chat && !initialChat) return <p role="status">Esta conversación de TikTok ya no está disponible en la bandeja.</p>;
  return (
    <SocialInbox key={draftScope + (chat ?? "")} draftScope={draftScope} initialChat={initialChat}
      apiBase="/api/asesor/social"
      canManageBot={false}
      canManageConnection={false}
      channel="tiktok"
      configured={Boolean(process.env.SOCIAL_INBOX_API_TOKEN)}
    />
  );
}
