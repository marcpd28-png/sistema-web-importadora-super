import { Globe, MessageCircle, MessageCircleMore, Music2, type LucideIcon } from "lucide-react";
import { messageChannelLabel } from "@/lib/message-channel-label";

export type ChannelLink = {
  label: string;
  href: string;
  icon: LucideIcon;
  unreadKey?: "web" | "whatsapp";
};

export function messageChannelLinks(panel: "admin" | "asesor"): ChannelLink[] {
  const base = `/${panel}/mensajes`;
  return [
    { href: `${base}/whatsapp`, label: messageChannelLabel("whatsapp"), icon: MessageCircle, unreadKey: "whatsapp" },
    { href: `${base}/web`, label: messageChannelLabel("web"), icon: Globe, unreadKey: "web" },
    { href: `${base}/messenger`, label: messageChannelLabel("messenger"), icon: MessageCircleMore },
    { href: `${base}/tiktok`, label: messageChannelLabel("tiktok"), icon: Music2 },
  ];
}
