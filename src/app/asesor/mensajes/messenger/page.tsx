import { redirect } from "next/navigation";
import { canUseMessageCenter, requireAdvisor } from "@/lib/auth";
import { listAdvisorQueue } from "@/lib/social-advisor-queue";
import { getAssignableAdvisors } from "@/lib/messages-service";
import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { SocialInbox } from "@/components/admin/messages/SocialInbox";

export const dynamic = "force-dynamic";

export default async function AdvisorMessengerPage() {
  const session = await requireAdvisor();
  if (!canUseMessageCenter(session)) redirect("/asesor");
  const [draftScope, advisors, initialPage] = await Promise.all([
    inboxDraftScope(),
    getAssignableAdvisors(),
    // A transient queue failure can be retried by the regular client loader.
    listAdvisorQueue(session.userId, "inbox", "", null).catch(() => undefined),
  ]);
  return (
    <SocialInbox advisors={advisors} key={draftScope} draftScope={draftScope}
      initialPage={initialPage}
      apiBase="/api/asesor/social"
      canManageBot={false}
      canManageConnection={false}
      channel="messenger"
      configured={Boolean(process.env.SOCIAL_INBOX_API_TOKEN)}
    />
  );
}
