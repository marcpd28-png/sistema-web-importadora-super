import { getAssignableAdvisors } from "@/lib/messages-service";
import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { SocialInbox } from "@/components/admin/messages/SocialInbox";
export const dynamic = "force-dynamic";
export default async function MessengerPage() {
  const [draftScope, advisors] = await Promise.all([inboxDraftScope(), getAssignableAdvisors()]);
  return <SocialInbox advisors={advisors} key={draftScope} draftScope={draftScope} channel="messenger" configured={Boolean(process.env.SOCIAL_INBOX_API_TOKEN)} authorizationUrl={`https://chatbot.tiendavirtualsuper.com/space/${process.env.SOCIAL_INBOX_WORKSPACE_ID || "11727941065966601"}/settings/channels/messenger`} />;
}
