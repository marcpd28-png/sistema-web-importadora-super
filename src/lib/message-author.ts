// The name is a snapshot from the authenticated session, never the current assignee.
export function staffName(name: unknown): string {
  if (typeof name !== "string" || name.includes("@")) return "Equipo";
  return name.trim().replace(/\s+/g, " ").slice(0, 80) || "Equipo";
}

export function chatAuthor(senderType: string, metadata: unknown) {
  if (senderType === "BOT") return "Super Bot";
  if (senderType !== "AGENT") return null;
  if (!metadata || typeof metadata !== "object") return "Equipo";
  if ("authorName" in metadata) return staffName(metadata.authorName);
  // YCloud also preserves the original staff name on acknowledged messages.
  return staffName("provider" in metadata && metadata.provider === "ycloud" && "author" in metadata ? metadata.author : null);
}

export function isBridgeReply(senderType: unknown, clientId: unknown) {
  // Reserved by the Messenger bridge for versioned automatic deliveries.
  return senderType === "api" && typeof clientId === "string" && /^95041204\d{32}$/.test(clientId);
}
