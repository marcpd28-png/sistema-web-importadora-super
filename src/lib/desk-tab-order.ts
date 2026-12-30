export const defaultDeskTabs = ["customer", "products", "sale"] as const;
export type DeskTab = typeof defaultDeskTabs[number];

export function isDeskTabOrder(value: unknown): value is DeskTab[] {
  return Array.isArray(value) && value.length === defaultDeskTabs.length &&
    defaultDeskTabs.every(id => value.includes(id));
}

// When a channel hides Products, keep its saved slot for the other channels.
export function moveDeskTab(order: readonly DeskTab[], visible: DeskTab[], from: DeskTab, to: DeskTab) {
  if (from === to || !visible.includes(from) || !visible.includes(to)) return [...order];
  const next = [...visible];
  next.splice(visible.indexOf(from), 1);
  next.splice(visible.indexOf(to), 0, from);
  let index = 0;
  return order.map(id => visible.includes(id) ? next[index++] : id);
}
