import { prisma } from "./prisma";

function panelKey(ownerId: string) {
  return { id: "desk-panel:" + ownerId, ownerId, kind: "customer-panel" };
}

export async function isDeskPanelCollapsed(ownerId: string) {
  const row = await prisma.advisorTool.findUnique({
    where: panelKey(ownerId),
    select: { body: true },
  });
  return row?.body === "collapsed";
}

export async function saveDeskPanelCollapsed(ownerId: string, collapsed: boolean) {
  const key = panelKey(ownerId);
  if (!collapsed) {
    await prisma.advisorTool.deleteMany({ where: key });
    return;
  }
  await prisma.advisorTool.upsert({
    where: { id: key.id },
    create: { ...key, label: "Panel del cliente", body: "collapsed" },
    update: { body: "collapsed" },
  });
}
