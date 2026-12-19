import { createHash } from "node:crypto";
import type { Evidence } from "./astra-policy";
import { photoIdentity } from "./astra-photo-id";
import type { SocialMessage } from "./social-inbox";
import { catalogPhotoCode } from "./telegram-product-image";

type Item = Evidence["products"][number];
type Receipt = { name: string; caption?: string | null };
const hash = (identity: string) => createHash("sha256").update(identity).digest("hex").slice(0, 32);
function fileKey(url: string) {
  const identity = photoIdentity(url);
  return identity && hash(identity);
}

export function messengerReceipts(messages: SocialMessage[]): Receipt[] {
  return messages.flatMap(m => m.messageType === "outgoing" && !m.systemEvent &&
    !m.deletedAt && !m.sendError && m.sourceId
    ? (m.attachments ?? []).flatMap(a => a.name && (!a.mimeType || /^image\//i.test(a.mimeType))
      ? [{ name: a.name, caption: m.text }] : []) : []);
}

export function localReceipts(messages: { direction: string; messageType: string; status: string | null;
  mediaUrl: string | null; content: string }[]): Receipt[] {
  return messages.flatMap(m => m.direction === "OUTBOUND" && m.messageType === "IMAGE" &&
    ["sent", "delivered", "read"].includes(m.status ?? "") && m.mediaUrl
    ? [{ name: m.mediaUrl, caption: m.content }] : []);
}

// Older uploads carried the SKU in the file name but no view ID. Only accept
// those when the matching standard caption confirms both model and view.
function historicView(name: string, caption?: string | null) {
  const file = name.replace(/^\/uploads\/documents\/\d+-[a-f0-9]{8}-/i, "");
  if (!caption || !/^[\w.-]{1,64}\.jpe?g$/i.test(file)) return;
  const stem = file.replace(/\.jpe?g$/i, "").toLowerCase();
  const extra = /^(.{1,64}) · Vista ([2-9]|\d{2,3})$/.exec(caption.trim());
  const primary = /^(?:\d+\. )?[^\n]*\(([^()\n]{1,64})\)(?:\n| · )/.exec(caption.trim());
  const code = extra?.[1] ?? primary?.[1];
  if (!code || !caption.includes(" por unidad") && !extra) return;
  const old = code.replace(/[^A-Za-z0-9._-]/g, "_").toLowerCase();
  if (old !== stem && old.replace(/[^a-z0-9_-]+/g, "-").replace(/-+/g, "-") !== stem) return;
  return code + ":" + (extra ? Number(extra[2]) : 1);
}

const photos = (p: Item) => [p.photo, ...(p.extraPhotos ?? [])].filter((u): u is string => !!u && catalogPhotoCode(u) === p.code);

export class SentPhotos {
  private files = new Set<string>();
  private views = new Set<string>();

  add(receipts: Receipt[]) {
    for (const { name, caption } of receipts) {
      const mark = /-apx-([a-f0-9]{32})\.jpe?g$/i.exec(name)?.[1];
      const key = mark?.toLowerCase() || fileKey(name);
      if (key) this.files.add(key);
      else {
        const view = historicView(name, caption);
        if (view) this.views.add(view);
      }
    }
  }

  private has(url: string, code: string, index: number) {
    const key = fileKey(url);
    return !!key && (this.files.has(key) || (index === 0 && this.files.has(hash("primary:" + code))) ||
      this.views.has(code + ":" + (index + 1)));
  }

  covers(evidence: Evidence) {
    return evidence.products.every(p => photos(p).every((url, i) => this.has(url, p.code, i)));
  }

  filter(evidence: Evidence): Evidence {
    if (evidence.photoIntent === "request") return evidence;
    const hidden = new Set<string>();
    for (const p of evidence.products) {
      photos(p).forEach((url, index) => {
        const key = fileKey(url);
        if (key && this.has(url, p.code, index)) hidden.add(key);
      });
    }
    return applyPhotoFilter({ ...evidence, hiddenPhotos: [...hidden] });
  }
}

// Reapply after live price/stock verification. A fresh database card must
// never reintroduce an attachment filtered out of the private draft.
export function applyPhotoFilter(evidence: Evidence): Evidence {
  if (evidence.photoIntent === "request" || (!evidence.hiddenPhotos?.length && evidence.photoIntent !== "avoid")) return evidence;
  const sent = new Set(evidence.hiddenPhotos);
  const products = evidence.products.map(item => {
    const all = photos(item);
    if (!all.length) return item;
    const indices: number[] = [];
    const remaining = all.filter((url, i) => {
      if (evidence.photoIntent === "avoid" || sent.has(fileKey(url) ?? "")) return false;
      indices.push(i + 1);
      return true;
    });
    if (remaining.length === all.length) return item;
    const next: Item = { ...item, photo: remaining[0] ?? null, photoViews: indices, omitted: all.length - remaining.length };
    delete next.extraPhotos;
    if (remaining.length > 1) next.extraPhotos = remaining.slice(1);
    return next;
  });
  return { ...evidence, products };
}
