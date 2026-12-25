import { createHmac, randomBytes } from "node:crypto";
import type { Answer } from "./astra-chat-cart";
import type { Evidence } from "./astra-policy";

// Local to this process. Do not log raw identifiers, free text, external
// responses, media URLs, addresses, or contents of checkout payloads.
const salt = randomBytes(32);
type Target = { channel: string; conversationId: string; messageId: string; receivedAt: Date };
type Reason = "checkout" | "retry" | "checkout-review" | "handoff" | "paused" | "duplicate" |
  "changed" | "invalid-answer" | "policy" | "private" | "generation" | "dispatch" | "error" | "proof";

export function turnTrace(job: Target, stage: "sale" | "draft" | "delivery", started: number,
  reason: Reason, outcome: string, data?: Pick<Answer,"cart"|"kind"> | Evidence) {
  try {
    const turn = createHmac("sha256", salt)
      .update(JSON.stringify([job.channel, job.conversationId, job.messageId])).digest("hex").slice(0,20);
    const codes = data && ("cart" in data
      ? data.cart.webOrder?.items.map(p=>p.code) ?? data.cart.choices
      : data.products?.map(p=>p.code));
    const candidates = (codes ?? []).slice(0,10).filter(c=>/^(?!\d{8,})[A-Z0-9_-]{2,32}$/i.test(c));
    const now = Date.now();
    console.info("[superbot]", JSON.stringify({turn,channel:job.channel,stage,reason,outcome,
      decision:data && "kind" in data ? data.kind : outcome, candidates,
      model:candidates.length===1 && codes?.length===1 ? candidates[0] : undefined,
      elapsedMs:Math.max(0,now-started),ageMs:Math.max(0,now-job.receivedAt.getTime())}));
  } catch {
    // Observability must never change a reservation, delivery or retry.
  }
}
