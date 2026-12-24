import { FacebookLiveInbox } from "@/components/admin/messages/FacebookLiveInbox";
import { requireMessagingOwner } from "@/lib/auth";

export const metadata = { title: "Comentarios de Facebook" };

export default async function FacebookCommentsPage() {
  await requireMessagingOwner();
  return <FacebookLiveInbox />;
}
