import { redirect } from "next/navigation";
import { canUseMessageCenter, requireAdvisor } from "@/lib/auth";
import { listAdvisorQueue } from "@/lib/social-advisor-queue";
import { getAssignableAdvisors } from "@/lib/messages-service";
import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { SocialInbox } from "@/components/admin/messages/SocialInbox";
import {prisma} from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function AdvisorMessengerPage({searchParams}:{searchParams:Promise<{chat?:string}>}) {
  const session = await requireAdvisor();
  if (!canUseMessageCenter(session)) redirect("/asesor");
  const {chat}=await searchParams;
  const row=chat&&/^\d{1,32}$/.test(chat)?await prisma.socialAdvisorQueue.findFirst({where:{channel:"messenger",conversationId:chat,OR:[{advisorId:null},{advisorId:session.userId}]}}):null;
  const initialChat=row?{id:row.conversationId,name:row.name,preview:row.preview,botEnabled:row.botEnabled}:undefined;
  const [draftScope, advisors, initialPage] = await Promise.all([
    inboxDraftScope(),
    getAssignableAdvisors(),
    // A transient queue failure can be retried by the regular client loader.
    listAdvisorQueue(session.userId, "inbox", "", null).catch(() => undefined),
  ]);
  return (
    <SocialInbox advisors={advisors} key={draftScope+chat} draftScope={draftScope} initialChat={initialChat}
      initialPage={initialPage}
      apiBase="/api/asesor/social"
      canManageBot={false}
      canManageConnection={false}
      channel="messenger"
      configured={Boolean(process.env.SOCIAL_INBOX_API_TOKEN)}
    />
  );
}
