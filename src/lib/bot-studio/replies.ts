import { prisma } from "../prisma";
import { candidates, renderText, type Input } from "./logic";
import { classifyTurn } from "./segments";
import type { ShopAssistantReply } from "../shop-assistant-types";

export async function resolveText(rule: { text: string; productCode: string | null }) {
  if (!rule.productCode) return renderText(rule.text);
  const row = await prisma.product.findUnique({
    where: { code: rule.productCode },
    select: {
      code: true,
      name: true,
      stockUnits: true,
      isVisible: true,
      unitPrice: true,
      wholesalePrice: true,
      wholesaleMinQty: true,
    },
  });
  return row ? renderText(rule.text, row) : null;
}

// Run inside the existing event reservation, never in an outbound webhook.
// Incoming turns can add membership once, without overwriting a manual tag.
export async function automaticReply(input: Input): Promise<ShopAssistantReply | null> {
  const scope = { channel: { in: ["all", input.channel] } };
  const customer = { channel: input.channel, conversationId: input.conversationId };
  const [, rules] = await Promise.all([
    prisma.$transaction(tx => classifyTurn(tx, customer, input.message)),
    prisma.botReplyRule.findMany({
      where: { ...scope, enabled: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    }),
  ]);
  if (!rules.length) return null;
  const memberships = rules.some((r) => r.segmentId)
    ? await prisma.botSegmentMember.findMany({ where: customer, select: { segmentId: true } })
    : [];
  const match = candidates(rules, input, new Set(memberships.map((m) => m.segmentId)))[0];
  if (!match) return null;
  const text = await resolveText(match);
  if (!text) return null;
  const stillActive = await prisma.botReplyRule.findUnique({
    where: { id: match.id, enabled: true, revision: match.revision },
    select: { id: true },
  });
  if (!stillActive) return null;
  return { text, meta: { intent: "owner-rule", usedOllama: false } };
}
