export type QueueAdvisor = { id: string; email: string; createdAt: Date };
const initialOrder = ['candy@importadora.com', 'kimberlin@importadora.com', 'geydy@importadora.com'];

export function orderQueueAdvisors<T extends QueueAdvisor>(advisors: T[]): T[] {
  const rank = (email: string) => { const n = initialOrder.indexOf(email.toLowerCase()); return n < 0 ? initialOrder.length : n; };
  return [...advisors].sort((a, b) => rank(a.email) - rank(b.email) || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
}

export function nextQueueAdvisor<T extends QueueAdvisor>(advisors: T[], lastId: string | null): T | null {
  const ordered = orderQueueAdvisors(advisors);
  if (!ordered.length) return null;
  return ordered[(ordered.findIndex(a => a.id === lastId) + 1) % ordered.length];
}
