import { prisma } from "./prisma";
import { defaultDeskTabs, isDeskTabOrder, type DeskTab } from "./desk-tab-order";

function panelKey(ownerId: string) {
  return { id: "desk-panel:" + ownerId, ownerId, kind: "customer-panel" };
}

function tabsKey(ownerId: string) {
  return { id: "desk-tabs:" + ownerId, ownerId, kind: "customer-tabs" };
}

export async function getDeskPanelPreferences(ownerId: string) {
  const rows = await prisma.advisorTool.findMany({
    where: { OR: [panelKey(ownerId), tabsKey(ownerId)] },
    select: { kind: true, body: true },
  });
  const order = rows.find(row => row.kind === "customer-tabs")?.body.split(",");
  return {
    collapsed: rows.some(row => row.kind === "customer-panel" && row.body === "collapsed"),
    order: isDeskTabOrder(order) ? order : [...defaultDeskTabs],
  };
}

export async function saveDeskTabOrder(ownerId: string, order: DeskTab[]) {
  const key = tabsKey(ownerId);
  const body = order.join(",");
  await prisma.advisorTool.upsert({
    where: { id: key.id },
    create: { ...key, label: "Orden de pestañas del cliente", body },
    update: { body },
  });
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
