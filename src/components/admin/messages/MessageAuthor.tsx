import { Bot, UserRound } from "lucide-react";

export function MessageAuthor({ name, pending }: { name?: string | null; pending?: boolean }) {
  const Icon = name === "Super Bot" ? Bot : UserRound;
  return (
    <div className="message-sender" style={{ display: "flex", alignItems: "center", gap: 4, overflowWrap: "anywhere" }}>
      {name && <Icon size={13} aria-hidden="true" style={{ flexShrink: 0 }} />}
      <span>{name ? pending ? name : `Respondió ${name}` : "Autor sin identificar"}</span>
    </div>
  );
}
