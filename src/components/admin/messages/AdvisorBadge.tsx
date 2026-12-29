import { UserRound } from "lucide-react";

export function AdvisorBadge({ name }: { name: string }) {
  return (
    <span className="conversation-advisor" title={name}>
      <UserRound size={12} strokeWidth={2.5} aria-hidden="true" />
      <span>{name}</span>
    </span>
  );
}
