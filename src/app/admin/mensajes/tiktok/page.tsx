import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { SocialInbox } from "@/components/admin/messages/SocialInbox";
export const dynamic = "force-dynamic";
export default async function TiktokPage() {
  const draftScope = await inboxDraftScope();
  return <SocialInbox key={draftScope} draftScope={draftScope} channel="tiktok" configured={Boolean(process.env.SOCIAL_INBOX_API_TOKEN)} authorizationUrl={`https://chatbot.tiendavirtualsuper.com/space/${process.env.SOCIAL_INBOX_WORKSPACE_ID || "11727941065966601"}/settings/channels/tiktok`} />;
}
