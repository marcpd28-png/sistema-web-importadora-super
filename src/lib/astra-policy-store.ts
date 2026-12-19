import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { defaults, policySchema, type Policy, type Revision, type AstraChannel } from "./astra-policy";

export const initial: Revision = { revision: 0, config: defaults, date: null };
function unpack(row: { revision: number; config: unknown; createdAt: Date }): Revision {
  return { revision: row.revision, config: policySchema.parse(row.config), date: row.createdAt.toISOString() };
}
export async function currentPolicy(channel: AstraChannel) {
  const row = await prisma.astraPolicy.findFirst({ where: { channel }, orderBy: { revision: "desc" } });
  return row ? unpack(row) : initial;
}
export async function revisions(channel: AstraChannel) {
  const rows = await prisma.astraPolicy.findMany({ where: { channel }, orderBy: { revision: "desc" }, take: 20 });
  return [...rows.map(unpack), initial];
}
export async function savePolicy(channel: AstraChannel, config: Policy, revision: number, authorId: string) {
  if ((await currentPolicy(channel)).revision !== revision) return null;
  try {
    return unpack(await prisma.astraPolicy.create({ data: {
      channel, config: policySchema.parse(config), authorId, revision: revision + 1,
    } }));
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return null;
    throw error;
  }
}
