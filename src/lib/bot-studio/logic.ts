import { messageChannelLabel } from "../message-channel-label";

// Reply rules have their own delivery scope. Selecting a segment must never
// enable a new transport or bypass human review.
export const channels = {
  all: "Messenger y TikTok",
  messenger: "Messenger",
  tiktok: "TikTok",
};
export const modes = {
  exact: "Frase exacta",
  contains: "Contiene una palabra o frase",
  prefix: "Empieza con",
  welcome: "Primer contacto",
};
export type Channel = Exclude<keyof typeof channels, "all">;
export const segmentChannels = ["whatsapp", "web", "messenger", "tiktok"] as const;
export type SegmentChannel = typeof segmentChannels[number];
export type Target = { channel: SegmentChannel; conversationId: string };
export function segmentLabel(selected: readonly string[]) {
  return segmentChannels.every(c => selected.includes(c)) ? "Todos los canales" : selected.map(messageChannelLabel).join(" · ");
}
export function supportsRule(selected: readonly string[], channel: string) {
  return channel === "all" ? selected.includes("messenger") && selected.includes("tiktok") : selected.includes(channel);
}
export type Segment = {
  id: string;
  name: string;
  channels: SegmentChannel[];
  description: string;
  keywords: string[];
  automatic: boolean;
  revision: number;
  _count: { members: number; rules: number };
};
export type Rule = {
  id: string;
  name: string;
  channel: string;
  mode: string;
  keywords: string[];
  text: string;
  productCode: string | null;
  priority: number;
  allowImage: boolean;
  segmentId: string | null;
  enabled: boolean;
  revision: number;
  correctionId: string | null;
};
export type CatalogItem = {
  name: string;
  code: string;
  stockUnits: number;
  isVisible: boolean;
  unitPrice: unknown;
  wholesalePrice: unknown;
  wholesaleMinQty: number;
};

export function canonical(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
export function matches(text: string, words: string[], mode: string) {
  const query = canonical(text);
  if (!query) return false;
  return words.some((word) => {
    const term = canonical(word);
    if (!term) return false;
    if (mode === "exact") return query === term;
    if (mode === "prefix") return (query + " ").startsWith(term + " ");
    return mode === "contains" && (" " + query + " ").includes(" " + term + " ");
  });
}

export type Input = Target & {
  channel: Channel;
  message: string;
  isFirstContact?: boolean;
  attachmentCount?: number;
  hasAttachments?: boolean;
  imageDataUrl?: string;
};
export function applies(
  rule: Pick<Rule, "channel" | "mode" | "keywords" | "segmentId" | "allowImage">,
  input: Input,
  membership: Set<string>,
) {
  if (rule.channel !== "all" && rule.channel !== input.channel) return false;
  if (rule.segmentId && !membership.has(rule.segmentId)) return false;
  if ((input.hasAttachments || input.imageDataUrl || input.attachmentCount) && !rule.allowImage) return false;
  if (rule.mode === "welcome") return input.isFirstContact === true;
  return matches(input.message, rule.keywords, rule.mode);
}
export function candidates<
  T extends Pick<Rule, "priority" | "mode" | "segmentId" | "keywords" | "allowImage" | "channel">,
>(rules: T[], input: Input, assigned: Set<string>) {
  const score = (r: T) =>
    (r.segmentId ? 10 : 0) +
    (r.channel !== "all" ? 5 : 0) +
    ["welcome", "contains", "prefix", "exact"].indexOf(r.mode);
  return rules
    .filter((r) => applies(r, input, assigned))
    .sort((a, b) => b.priority - a.priority || score(b) - score(a));
}
export const fields = ["nombre", "codigo", "precio", "stock", "mayorista", "minimo"];
export function renderText(text: string, row?: CatalogItem | null) {
  if (!row) return text.includes("{{") ? null : text;
  if (!row.isVisible || row.stockUnits < 1 || !(Number(row.unitPrice) > 0)) return null;
  const wholesale = Number(row.wholesalePrice);
  if (
    /\{\{(?:mayorista|minimo)\}\}/.test(text) &&
    (!(wholesale > 0) || row.wholesaleMinQty < 2 || row.stockUnits < row.wholesaleMinQty)
  )
    return null;
  const values: Record<string, string> = {
    nombre: row.name,
    codigo: row.code,
    precio: "S/ " + Number(row.unitPrice).toFixed(2),
    stock: String(row.stockUnits),
    mayorista: "S/ " + wholesale.toFixed(2),
    minimo: String(row.wholesaleMinQty),
  };
  const result = text.replace(/\{\{([a-z]+)\}\}/g, (_, k) => values[k] ?? "");
  return result.length > 950 ? null : result;
}
