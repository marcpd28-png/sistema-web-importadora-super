import { requireMessagingOwner } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { whatsAppUsage } from "@/lib/ycloud-usage";
import { revisions } from "@/lib/astra-policy-store";
import { draftServices } from "@/lib/whatsapp-draft";
import { liveSuperBotModel, superBotResponseOptions } from "@/lib/super-bot-model";
import { DEFAULT_STORE_HOURS } from "@/lib/store-hours";
import { AstraStudio } from "@/components/admin/messages/AstraStudio";

export const metadata = { title: "Centro de entrenamiento de Superbot | Mensajes" };

export default async function AstraPage({ searchParams }: { searchParams: Promise<{ publicaciones?: string; reglas?: string }> }) {
  await requireMessagingOwner();
  const [MESSENGER, WHATSAPP, WEB, available, products, sellable, categories, synced, settings, accepted, pending,controls,usage] =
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
      whatsAppUsage().catch(()=>null),
    ]);
  const on=(name:string)=>controls.some(c=>c.channel===name&&c.enabledFrom&&+c.enabledFrom<=Date.now());
  const params=await searchParams;
  const whatsappReady=!!usage?.sendingConfigured && !usage.botPaused && on("WHATSAPP_VENTAS");
  const redirect="Las consultas por productos agotados pueden recibir fotos y precios aquí. Otras consultas nuevas se derivan al chat web.";
  const whatsappNotice=[
    !usage ? "No se pudo verificar el cupo de WhatsApp." : usage.botPaused ? "Envíos automáticos pausados por cupo mensual agotado." : "",
    usage && !usage.sendingConfigured ? "Los envíos por YCloud están sin configurar." : "",
    usage?.billing ? "YCloud reportó un problema de saldo en los últimos envíos." : "",
    whatsappReady ? redirect : "",
  ].filter(Boolean).join(" ");
  return <AstraStudio directory={params.reglas==="1"} publications={params.publicaciones} versions={{ MESSENGER, WHATSAPP, WEB }} source={{
    delivery:{
      WEB:{verified:on("WEB")},
      MESSENGER:{verified:on("MESSENGER"),cart:on("MESSENGER")&&on("MESSENGER_VENTAS"),notice:on("MESSENGER")&&on("MESSENGER_VENTAS")?redirect:undefined},
      WHATSAPP:{verified:on("WHATSAPP")&&whatsappReady,cart:whatsappReady,notice:whatsappNotice},
    },
    available, products, sellable, categories, sync: synced._max.lastSyncedAt?.toISOString() ?? null,
    hours: settings?.supportHours?.trim() || DEFAULT_STORE_HOURS, legacyCards: settings?.botProductCardLimit ?? 5,
    accepted, pending, model: liveSuperBotModel(), effort: superBotResponseOptions.reasoning.effort,
    tokens: superBotResponseOptions.max_output_tokens, timeout: Number(process.env.SUPER_BOT_LIVE_TIMEOUT_MS) || 8000,
  }} />;
}
