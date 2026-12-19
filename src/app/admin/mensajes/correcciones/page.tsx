import { requireMessagingOwner } from "@/lib/auth";
import { CorrectionWorkspace } from "@/components/admin/messages/CorrectionWorkspace";

export default async function CorrectionsPage({ searchParams }: {
  searchParams: Promise<{ channel?: string; conversationId?: string }>;
}) {
  await requireMessagingOwner();
  const { channel, conversationId } = await searchParams;
  const chat = (channel === "messenger" || channel === "tiktok") && conversationId && /^\d{1,80}$/.test(conversationId)
    ? { channel, conversationId } : undefined;
  return <CorrectionWorkspace key={chat ? channel + ":" + conversationId : "all"} chat={chat} />;
}
