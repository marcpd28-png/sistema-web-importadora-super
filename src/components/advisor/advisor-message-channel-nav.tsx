"use client";

import Link from "next/link";
import { ChevronDown, MessageCircle, MessageCircleMore, Music2, Send } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import styles from "./advisor-message-channel-nav.module.css";

const channels = [
  { href: "/asesor/mensajes/whatsapp", label: "WhatsApp", icon: MessageCircle },
  { href: "/asesor/mensajes", label: "Telegram", icon: Send },
  { href: "/asesor/mensajes/messenger", label: "Messenger", icon: MessageCircleMore },
  { href: "/asesor/mensajes/tiktok", label: "TikTok", icon: Music2 },
] as const;

export function AdvisorMessageChannelNav() {
  const pathname = usePathname();
  const router = useRouter();
  const current = channels.find(({ href }) => pathname === href || (href !== "/asesor/mensajes" && pathname.startsWith(`${href}/`))) ?? channels[1];
  return (
    <nav aria-label="Canal de mensajes" className={styles.navigation} data-channel-switcher="advisor">
      <h1 className={styles.title}>Mensajes</h1>
      <div className={styles.links}>
        {channels.map(({ href, icon: Icon, label }) => (
          <Link aria-current={current.href === href ? "page" : undefined} className={styles.link} href={href} key={href}>
            <Icon aria-hidden="true" size={18} /><span>{label}</span>
          </Link>
        ))}
      </div>
      <label className={styles.channelPicker}>
        <span className="sr-only">Canal de mensajes</span>
        <current.icon aria-hidden="true" size={18} />
        <select value={current.href} onChange={(event) => router.push(event.target.value)}>
          {channels.map(({ href, label }) => <option key={href} value={href}>{label}</option>)}
        </select>
        <ChevronDown aria-hidden="true" size={16} />
      </label>
    </nav>
  );
}
