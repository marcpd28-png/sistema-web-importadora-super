export function messageChannelLabel(channel: string | null) {
  switch (channel?.toLowerCase()) {
    case "web": return "Chat Web";
    case "whatsapp": return "WhatsApp";
    case "messenger": return "Messenger";
    case "tiktok": return "TikTok";
    default: return channel || "Sin canal";
  }
}
