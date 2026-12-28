import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { requireMessagingOwner } from "@/lib/auth";
import { getLinkedTikTokChat } from "@/lib/social-advisor-queue";
import { SocialInbox } from "@/components/admin/messages/SocialInbox";
export const dynamic = "force-dynamic";
export default async function TiktokPage({ searchParams }: { searchParams: Promise<{ chat?: string }> }) {
  await requireMessagingOwner();
  const { chat } = await searchParams;
  const [draftScope, initialChat] = await Promise.all([inboxDraftScope(), getLinkedTikTokChat(chat)]);
  if (chat && !initialChat) return <p role="status">Esta conversación de TikTok ya no está disponible en la bandeja.</p>;
  return <SocialInbox key={draftScope + (chat ?? "")} draftScope={draftScope} initialChat={initialChat} channel="tiktok" configured={Boolean(process.env.SOCIAL_INBOX_API_TOKEN)} authorizationUrl={`https://chatbot.tiendavirtualsuper.com/space/${process.env.SOCIAL_INBOX_WORKSPACE_ID || "11727941065966601"}/settings/channels/tiktok`} />;
}
