export const mobileChannels = {
  whatsapp: "WhatsApp",
  web: "Chat Web",
  messenger: "Messenger",
  tiktok: "TikTok",
} as const;

export type MobileChannel = keyof typeof mobileChannels;
export type MobileInboxView = "pending" | "mine" | "all" | "withoutHuman" | "online";
export type MobileResponsibility = "all" | "mine" | "unassigned";
export type MobileInboxOrder = "wait" | "activity";

export type MobileChatRow = {
  id: string;
  channel: MobileChannel;
  name: string;
  phone?: string;
  preview: string;
  assignee: string | null;
  assigneeHue?: number;
  pendingSince: number | null;
  activityAt: number;
};

export type MobileChannelPage = {
  rows: MobileChatRow[];
  pendingCount: number;
  next: number | null;
};

function mobileChatOrder(row: MobileChatRow, byWait: boolean) {
  return byWait ? row.pendingSince ?? row.activityAt : -row.activityAt;
}

export function mergeMobileChatPages(
  pages: readonly MobileChannelPage[],
  view: MobileInboxView,
  order: MobileInboxOrder = "wait",
) {
  const byWait = view === "pending" && order === "wait";
  // A source with another page may still contain conversations ahead of
  // other sources' rows. Keep those rows buffered until its next read.
  const boundary = Math.min(Infinity, ...pages
    .filter(page => page.next && page.rows.length)
    .map(page => mobileChatOrder(page.rows[page.rows.length - 1], byWait)));
  return pages.flatMap(page => page.rows)
    .filter(row => mobileChatOrder(row, byWait) <= boundary)
    .sort((a, b) => mobileChatOrder(a, byWait) - mobileChatOrder(b, byWait) ||
      b.activityAt - a.activityAt || a.channel.localeCompare(b.channel) ||
      b.id.localeCompare(a.id));
}
