import { requireMessagingOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revisions } from "@/lib/astra-policy-store";
import { draftServices } from "@/lib/whatsapp-draft";
import { liveSuperBotModel, superBotResponseOptions } from "@/lib/super-bot-model";
import { DEFAULT_STORE_HOURS } from "@/lib/store-hours";
import { AstraStudio } from "@/components/admin/messages/AstraStudio";

export const metadata = { title: "Centro de entrenamiento de Superbot | Mensajes" };

export default async function AstraPage({ searchParams }: { searchParams: Promise<{ publicaciones?: string; reglas?: string }> }) {
  await requireMessagingOwner();
  const [MESSENGER, WHATSAPP, WEB, available, products, sellable, categories, synced, settings, accepted, pending,controls] =
    await Promise.all([
      revisions("MESSENGER"), revisions("WHATSAPP"), revisions("WEB"), draftServices.enabled(),
      prisma.product.count(),
      prisma.product.count({ where: { isVisible: true, stockUnits: { gt: 0 }, unitPrice: { gt: 0 } } }),
      prisma.category.count(),
      prisma.product.aggregate({ _max: { lastSyncedAt: true } }),
      prisma.storeSettings.findUnique({ where: { id: 1 }, select: { supportHours: true, botProductCardLimit: true } }),
      prisma.superBotCorrection.count({ where: { channel: "messenger", status: "ACCEPTED" } }),
      prisma.superBotCorrection.count({ where: { channel: "messenger", status: "PENDING" } }),
      prisma.astraDeliveryChannel.findMany({select:{channel:true,enabledFrom:true}}),
    ]);
  const on=(name:string)=>controls.some(c=>c.channel===name&&c.enabledFrom&&+c.enabledFrom<=Date.now());
  const params=await searchParams;
  return <AstraStudio directory={params.reglas==="1"} publications={params.publicaciones} versions={{ MESSENGER, WHATSAPP, WEB }} source={{
    delivery:{
      WEB:{verified:on("WEB")},
      MESSENGER:{verified:on("MESSENGER"),cart:on("MESSENGER")&&on("MESSENGER_VENTAS")},
      WHATSAPP:{verified:on("WHATSAPP")&&on("WHATSAPP_VENTAS"),cart:on("WHATSAPP_VENTAS")},
    },
    available, products, sellable, categories, sync: synced._max.lastSyncedAt?.toISOString() ?? null,
    hours: settings?.supportHours?.trim() || DEFAULT_STORE_HOURS, legacyCards: settings?.botProductCardLimit ?? 5,
    accepted, pending, model: liveSuperBotModel(), effort: superBotResponseOptions.reasoning.effort,
    tokens: superBotResponseOptions.max_output_tokens, timeout: Number(process.env.SUPER_BOT_LIVE_TIMEOUT_MS) || 8000,
  }} />;
}
