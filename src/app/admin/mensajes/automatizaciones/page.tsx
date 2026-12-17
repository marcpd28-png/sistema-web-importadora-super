import { BotStudio } from "@/components/admin/messages/BotStudio";
import { requireMessagingOwner } from "@/lib/auth";

export default async function AutomationPage() {
  await requireMessagingOwner();
  return <BotStudio />;
}
