import { prisma } from "../prisma";
import { candidates, matches, renderText, type Input } from "./logic";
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
  const [groups, rules] = await Promise.all([
    prisma.botSegment.findMany({ where: { ...scope, automatic: true }, select: { id: true, keywords: true } }),
    prisma.botReplyRule.findMany({
      where: { ...scope, enabled: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    }),
  ]);
  const added = groups.filter((group) => matches(input.message, group.keywords, "contains"));
  if (added.length)
    await prisma.botSegmentMember.createMany({
      data: added.map((group) => ({ ...customer, segmentId: group.id, source: "keyword" })),
      skipDuplicates: true,
    });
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
