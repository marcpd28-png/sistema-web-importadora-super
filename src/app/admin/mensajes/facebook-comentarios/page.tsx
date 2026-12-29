import { FacebookLiveInbox } from "@/components/admin/messages/FacebookLiveInbox";
import { inboxDraftScope } from "@/lib/inbox-draft-scope";
import { requireMessagingOwner } from "@/lib/auth";

export const metadata = { title: "Comentarios de Facebook" };

export default async function FacebookCommentsPage() {
  await requireMessagingOwner();
  return <FacebookLiveInbox scope={await inboxDraftScope()} />;
}
