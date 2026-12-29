import { UserRound } from "lucide-react";
import type { CSSProperties } from "react";
import { advisorHue } from "@/lib/advisor-color";

export function AdvisorBadge({ name, hue = advisorHue(name) }: { name: string; hue?: number }) {
  return (
    <span className="conversation-advisor" title={name} style={{ "--advisor-hue": hue } as CSSProperties}>
      <UserRound size={12} strokeWidth={2.5} aria-hidden="true" />
      <span>{name}</span>
    </span>
  );
}
