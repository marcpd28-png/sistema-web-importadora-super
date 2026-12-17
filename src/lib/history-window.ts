export const HISTORY_WINDOW_SIZE = 120;

// Center the previous boundary in the new window. The overlap gives the
// browser a real message to anchor even with variable-height attachments.
export function historyWindow(rows: readonly { id: string }[], focus: string | null) {
  const latest = Math.max(0, rows.length - HISTORY_WINDOW_SIZE);
  const index = focus && latest ? rows.findIndex(row => row.id === focus) : -1;
  const start = index < 0 ? latest : Math.min(latest, Math.max(0, index - HISTORY_WINDOW_SIZE / 2));
  return { start, end: Math.min(rows.length, start + HISTORY_WINDOW_SIZE) };
}
