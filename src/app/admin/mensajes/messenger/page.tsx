import { requireMessagingOwner } from "@/lib/auth";
import { socialConversation } from "@/lib/social-inbox";
import { getAssignableAdvisors } from "@/lib/messages-service";
import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { SocialInbox } from "@/components/admin/messages/SocialInbox";
export const dynamic = "force-dynamic";
export default async function MessengerPage({searchParams}:{searchParams:Promise<{chat?:string}>}) {
  await requireMessagingOwner();
  const {chat}=await searchParams;
  const source=chat && /^\d{1,32}$/.test(chat) ?
    await socialConversation(chat,"messenger").catch(()=>null) : null;
  const row=source?.conversation;
  const initialChat=row && row.id===chat ? {id:row.id,name:row.contact?.fullName||row.contact?.firstName||"Messenger",
    preview:"",botEnabled:row.botEnabled} : undefined;
  if(chat && !initialChat) return <p>No se pudo abrir esa conversación de Messenger. Verifica si sigue disponible.</p>;
  const [draftScope, advisors] = await Promise.all([inboxDraftScope(), getAssignableAdvisors()]);
  return <SocialInbox advisors={advisors} key={draftScope+chat} initialChat={initialChat} draftScope={draftScope} channel="messenger" configured={Boolean(process.env.SOCIAL_INBOX_API_TOKEN)} authorizationUrl={`https://chatbot.tiendavirtualsuper.com/space/${process.env.SOCIAL_INBOX_WORKSPACE_ID || "11727941065966601"}/settings/channels/messenger`} />;
}
