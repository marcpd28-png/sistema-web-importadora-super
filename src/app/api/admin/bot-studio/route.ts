import { z } from "zod";
import { Prisma } from "@prisma/client";
import { getMessagingOwnerSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { canonical, fields, segmentChannels, supportsRule } from "@/lib/bot-studio/logic";
import { resolveText } from "@/lib/bot-studio/replies";
import { fingerprintSuperBotEvent as digest } from "@/lib/super-bot-security";
import { socialConversation } from "@/lib/social-inbox";

const id = z.string().regex(/^[\w-]{1,90}$/);
const version = { id, revision: z.number().int().positive() };
const base = {
  id: id.optional(),
  revision: z.number().int().nonnegative(),
  name: z.string().trim().min(1).max(90),
  keywords: z
    .array(
      z
        .string()
        .trim()
        .max(160)
        .refine((s) => !!canonical(s)),
    )
    .max(40),
};
const rule = z
  .object({
    ...base,
    channel: z.enum(["all", "messenger", "tiktok"]),
    mode: z.enum(["exact", "contains", "prefix", "welcome"]),
    text: z.string().trim().min(1).max(900),
    productCode: z.string().trim().min(1).max(64).nullable(),
    priority: z.number().int().min(0).max(100),
    segmentId: id.nullable(),
    allowImage: z.boolean(),
    correctionId: id.nullable(),
  })
  .strict();
const segmentChannel = z.enum(segmentChannels);
const segment = z.object({
  ...base, description: z.string().trim().max(350), automatic: z.boolean(),
  channels: z.array(segmentChannel).min(1).max(segmentChannels.length)
    .refine(values => new Set(values).size === values.length)
    .transform(values => segmentChannels.filter(c => values.includes(c))),
}).strict();
const customer = z
  .object({
    channel: segmentChannel,
    conversationId: z.string().trim().min(1).max(160),
  })
  .strict();
const cmd = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), rule, suggestionId: id.optional() }).strict(),
  z.object({ action: z.literal("rejectSuggestion"), id }).strict(),
  z.object({ action: z.literal("simulate"), rule }).strict(),
  z.object({ action: z.literal("switch"), ...version, enabled: z.boolean() }).strict(),
  z.object({ action: z.literal("removeRule"), ...version }).strict(),
  z.object({ action: z.literal("segment"), segment }).strict(),
  z.object({ action: z.literal("removeSegment"), ...version }).strict(),
  z.object({ action: z.literal("assign"), customer, segmentId: id, assigned: z.boolean() }).strict(),
]);
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
class Invalid extends Error {}
function failure(e: unknown) {
  if (e instanceof Invalid) return json({ error: e.message }, 409);
  if (e instanceof z.ZodError)
    return json({ error: "Revisa los campos, la longitud del texto y las palabras clave." }, 400);
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2002")
      return json(
        { error: "Ya existe el nombre o una respuesta para esta corrección. Abre la existente." },
        409,
      );
    if (["P2003", "P2025", "P2034"].includes(e.code))
      return json({ error: "Cambió el registro o está en uso. Actualiza antes de continuar." }, 409);
  }
  return json({ error: "No se pudo completar la operación. Vuelve a intentarlo." }, 500);
}

export async function GET(request: Request) {
  if (!(await getMessagingOwnerSession())) return json({ error: "No autorizado." }, 403);
  try {
    const query = new URL(request.url).searchParams;
    if (query.has("suggestions")) {
      const where = { status: "PENDING" };
      const [pending, suggestions] = await Promise.all([
        prisma.botSuggestion.count({ where }),
        prisma.botSuggestion.findMany({
          where, take: 30, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true, channel: true, category: true, question: true, reply: true,
            createdAt: true, advisor: { select: { name: true } },
          },
        }),
      ]);
      return json({ pending, suggestions });
    }
    if (query.has("members")) {
      const segmentId = id.parse(query.get("members"));
      const members = await prisma.botSegmentMember.findMany({
        where: { segmentId }, orderBy: { createdAt: "desc" },
        select: { conversationId: true, channel: true, source: true, createdAt: true },
      });
      const localIds = members.filter(m => m.channel === "web" || m.channel === "whatsapp").map(m => m.conversationId);
      const local = localIds.length ? await prisma.conversation.findMany({
        where: { id: { in: localIds }, channel: { in: ["WEB", "WHATSAPP"] } },
        select: { id: true, channel: true, contact: { select: { name: true } } },
      }) : [];
      const names = new Map(local.map(c => [c.channel.toLowerCase() + ":" + c.id, c.contact.name]));
      return json({
        members: members.map(m => ({ ...m, name: names.get(m.channel + ":" + m.conversationId) })),
      });
    }
    const target = query.has("channel") ? customer.parse(Object.fromEntries(query)) : null;
    const [segments, rules, member] = await Promise.all([
      prisma.botSegment.findMany({
        where: target ? { channels: { has: target.channel } } : undefined,
        include: { _count: { select: { members: true, rules: true } } },
        orderBy: { name: "asc" },
      }),
      target
        ? []
        : prisma.botReplyRule.findMany({
            orderBy: [{ priority: "desc" }, { updatedAt: "desc" }],
            omit: { updatedBy: true },
          }),
      target ? prisma.botSegmentMember.findMany({ where: target, select: { segmentId: true } }) : [],
    ]);
    return json({ segments, rules, assigned: member.map((m) => m.segmentId) });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request) {
  const owner = await getMessagingOwnerSession();
  if (!owner) return json({ error: "No autorizado." }, 403);
  const origin = URL.parse(request.headers.get("origin") ?? "");
  if (
    !origin ||
    !["https:", "http:"].includes(origin.protocol) ||
    origin.host !== request.headers.get("host")?.toLowerCase()
  )
    return json({ error: "Origen no autorizado." }, 403);
  try {
    const input = cmd.parse(await request.json().catch(() => null));
    if (input.action === "assign" && input.assigned) {
      const { channel, conversationId } = input.customer;
      if (channel === "messenger" || channel === "tiktok") {
        const result = await socialConversation(conversationId, channel, AbortSignal.timeout(8000));
        if (result.conversation.id !== conversationId) throw new Invalid("Revisa el chat seleccionado.");
      } else {
        const local = await prisma.conversation.findFirst({
          where: { id: conversationId, channel: channel === "web" ? "WEB" : "WHATSAPP" },
          select: { id: true },
        });
        if (!local) throw new Invalid("El chat no pertenece al canal elegido.");
      }
    }
    if (input.action === "save" || input.action === "simulate") {
      const r = input.rule;
      if (r.mode !== "welcome" && !r.keywords.length) throw new Invalid("Añade al menos una palabra o frase.");
      if (r.text.replace(/\{\{([a-z]+)\}\}/g, (tag, k) => (fields.includes(k) ? "" : tag)).match(/\{\{|\}\}/))
        throw new Invalid("Revisa los campos del catálogo insertados.");
      if (r.text.includes("{{") && !r.productCode)
        throw new Invalid("Indica un código de producto para los datos del catálogo.");
      const example = await resolveText(r);
      if (input.action === "simulate") return json({ example });
      if (!example) throw new Invalid("Comprueba el código, el stock disponible y los campos de precio.");
    }
    const result = await prisma.$transaction(
      async (tx) => {
        switch (input.action) {
          case "segment": {
            const { id, revision, ...data } = input.segment;
            if (data.automatic && !data.keywords.length)
              throw new Invalid("El segmento automático necesita palabras clave.");
            if (!id) return tx.botSegment.create({ data });
            const found = await tx.botSegment.findUniqueOrThrow({
              where: { id, revision },
              select: {
                members: { where: { channel: { notIn: data.channels } }, take: 1, select: { channel: true } },
                rules: { select: { channel: true } },
              },
            });
            if (found.members.length || found.rules.some(r => !supportsRule(data.channels, r.channel)))
              throw new Invalid("Retira los chats y desvincula las respuestas de los canales que quieres quitar.");
            return tx.botSegment.update({
              where: { id, revision },
              data: { ...data, revision: { increment: 1 } },
            });
          }
          case "removeSegment":
            return tx.botSegment.delete({
              where: { id: input.id, revision: input.revision, members: { none: {} }, rules: { none: {} } },
            });
          case "assign": {
            const key = { segmentId: input.segmentId, ...input.customer };
            if (!input.assigned) {
              const removed = await tx.botSegmentMember.deleteMany({ where: key });
              if (removed.count) await tx.botSegmentRemoval.upsert({
                where: { segmentId_channel_conversationId: key }, create: { ...key, removedAt: new Date() }, update: { removedAt: new Date() },
              });
              return removed;
            }
            const group = await tx.botSegment.findFirst({
              where: { id: input.segmentId, channels: { has: input.customer.channel } }, select: { id: true },
            });
            if (!group) throw new Invalid("El segmento no incluye este canal.");
            return tx.botSegmentMember.upsert({
              where: { segmentId_channel_conversationId: key },
              create: key,
              update: { source: "manual" },
            });
          }
          case "rejectSuggestion":
            return tx.botSuggestion.update({
              where: { id: input.id, status: "PENDING" },
              data: { status: "REJECTED", reviewedAt: new Date(), reviewedBy: owner.userId },
            });
          case "save": {
            const { id, revision, ...data } = input.rule;
            if (data.segmentId) {
              const group = await tx.botSegment.findUniqueOrThrow({
                where: { id: data.segmentId }, select: { channels: true },
              });
              if (!supportsRule(group.channels, data.channel))
                throw new Invalid("El segmento no incluye todos los canales de la respuesta.");
            }
            if (data.correctionId)
              await tx.superBotCorrection.findUniqueOrThrow({
                where: { id: data.correctionId, channel: data.channel, status: { in: ["PENDING", "REVOKED"] } },
              });
            const changes = { ...data, updatedBy: owner.userId };
            if (input.suggestionId) {
              if (id || data.correctionId) throw new Invalid("Crea un borrador nuevo para esta propuesta.");
              const draft = await tx.botReplyRule.create({ data: { ...changes, enabled: false } });
              // Concurrent reviews must not produce two drafts or revive a rejected proposal.
              await tx.botSuggestion.update({
                where: { id: input.suggestionId, channel: data.channel, status: "PENDING" },
                data: { status: "DRAFTED", reviewedBy: owner.userId, reviewedAt: new Date(), ruleId: draft.id },
              });
              return draft;
            }
            if (!id) return tx.botReplyRule.create({ data: changes });
            return tx.botReplyRule.update({
              where: { id, revision, enabled: false, AND: { correctionId: data.correctionId } },
              data: { ...changes, revision: { increment: 1 } },
            });
          }
          case "removeRule":
            return tx.botReplyRule.delete({
              where: { id: input.id, revision: input.revision, enabled: false },
            });
          case "switch": {
            const current = await tx.botReplyRule.findUniqueOrThrow({
              where: { id: input.id, revision: input.revision, enabled: !input.enabled },
            });
            if (input.enabled && !(await resolveText(current)))
              throw new Invalid("Vuelve a comprobar el producto y el stock.");
            if (current.correctionId) {
              const activeKey = digest(["manual", current.id]);
              const updated = await tx.superBotCorrection.updateMany({
                where: {
                  id: current.correctionId,
                  channel: current.channel,
                  ...(input.enabled
                    ? { status: { in: ["PENDING", "REVOKED"] } }
                    : { status: "ACCEPTED", activeKey }),
                },
                data: {
                  status: input.enabled ? "ACCEPTED" : "REVOKED",
                  activeKey: input.enabled ? activeKey : null,
                  productCode: current.productCode,
                  productId: null,
                  preview: current.text,
                  rule: "Respuesta personalizada · " + current.name,
                  reviewedAt: new Date(),
                  reviewedBy: owner.userId,
                },
              });
              if (updated.count !== 1)
                throw new Invalid("La corrección ya cambió de estado. Actualiza la página.");
            }
            return tx.botReplyRule.update({
              where: { id: current.id, revision: current.revision },
              data: { enabled: input.enabled, revision: { increment: 1 }, updatedBy: owner.userId },
            });
          }
        }
      },
      { isolationLevel: "Serializable" },
    );
    return json({ ok: true, id: "id" in result ? result.id : undefined });
  } catch (e) {
    return failure(e);
  }
}
