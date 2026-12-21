import { Bot, UserRound } from "lucide-react";

export function MessageAuthor({ name, pending }: { name?: string | null; pending?: boolean }) {
  const display = name === "Astra" || name === "Super Bot" ? "Superbot" : name;
  const Icon = display === "Superbot" ? Bot : UserRound;
  return (
    <div className="message-sender" style={{ display: "flex", alignItems: "center", gap: 4, overflowWrap: "anywhere" }}>
      {name && <Icon size={13} aria-hidden="true" style={{ flexShrink: 0 }} />}
      <span>{display ? pending ? display : `Respondió ${display}` : "Autor sin identificar"}</span>
    </div>
  );
}
