import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { SocialInbox } from "@/components/admin/messages/SocialInbox";

export const dynamic = "force-dynamic";

export default async function AdvisorMessengerPage() {
  const draftScope = await inboxDraftScope();
  return (
    <SocialInbox key={draftScope} draftScope={draftScope}
      apiBase="/api/asesor/social"
      canManageBot={false}
      canManageConnection={false}
      channel="messenger"
      configured={Boolean(process.env.SOCIAL_INBOX_API_TOKEN)}
    />
  );
}
