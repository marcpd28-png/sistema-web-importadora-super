"use client";

import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { messageChannelLinks } from "@/components/admin/messages/channel-navigation";
import { MessagesMenuToggle } from "@/components/admin/messages/layout/MessagesMenuToggle";
import { useUnreadCounts } from "@/components/admin/messages/use-unread-counts";
import styles from "./advisor-message-channel-nav.module.css";

const channels = messageChannelLinks("asesor");

export function AdvisorMessageChannelNav({compactTitle=false}:{compactTitle?:boolean}={}) {
  const pathname = usePathname();
  const router = useRouter();
  const unread = useUnreadCounts();
  const current = channels.find(({ href }) => pathname === href || pathname.startsWith(`${href}/`)) ?? channels[0];
  return (
    <nav aria-label="Canal de mensajes" className={styles.navigation} data-channel-switcher="advisor">
      {!compactTitle && <MessagesMenuToggle />}
      {compactTitle ? <h2 className={styles.title}>Abrir chat</h2> : <h1 className={styles.title}>Mensajes</h1>}
      <div className={styles.links} data-home={compactTitle}>
        {channels.map(({ href, icon: Icon, label, unreadKey }) => (
          <Link aria-current={!compactTitle && current.href === href ? "page" : undefined} className={styles.link} href={href} key={href}>
            <Icon aria-hidden="true" size={18} /><span>{label}</span>
            {unreadKey && unread[unreadKey] > 0 && (
              <span className="admin-nav-badge" aria-label={`${unread[unreadKey]} sin leer`}>{unread[unreadKey]}</span>
            )}
          </Link>
        ))}
      </div>
      {!compactTitle && <label className={styles.channelPicker}>
        <span className="sr-only">Canal de mensajes</span>
        <current.icon aria-hidden="true" size={18} />
        <select value={current.href} onChange={(event) => router.push(event.target.value)}>
          {channels.map(({ href, label, unreadKey }) => (
            <option key={href} value={href}>{unreadKey && unread[unreadKey] > 0 ? `${label} (${unread[unreadKey]})` : label}</option>
          ))}
        </select>
        <ChevronDown aria-hidden="true" size={16} />
      </label>}
    </nav>
  );
}
