// Run against the active release. The absence of a channel always means manual review.
import { PrismaClient } from "@prisma/client";
const [action = "status", ...channels] = process.argv.slice(2);
if (
  !["status", "activate", "pause"].includes(action) ||
  (action !== "status" && !channels.length) ||
  channels.some((c) => !["MESSENGER", "WEB", "MESSENGER_VENTAS", "WHATSAPP_VENTAS"].includes(c))
) {
  throw new Error("Uso: astra-verified-channels.mjs status | activate o pause con WEB, MESSENGER, MESSENGER_VENTAS o WHATSAPP_VENTAS");
}
const db = new PrismaClient();
try {
  const state = await db.$transaction(async (tx) => {
    for (const channel of new Set(channels)) {
      if (action === "activate") {
        await tx.$executeRaw`
          INSERT INTO "AstraDeliveryChannel" ("channel","enabledFrom")
          VALUES (${channel},clock_timestamp() AT TIME ZONE 'UTC')
          ON CONFLICT ("channel") DO UPDATE SET "enabledFrom"=EXCLUDED."enabledFrom"
          WHERE "AstraDeliveryChannel"."enabledFrom" IS NULL`;
      } else if (action === "pause") {
        await tx.astraDeliveryChannel.updateMany({ where: { channel }, data: { enabledFrom: null } });
      }
    }
    return tx.astraDeliveryChannel.findMany({ orderBy: { channel: "asc" } });
  });
  for (const channel of ["MESSENGER", "WEB", "WHATSAPP", "MESSENGER_VENTAS", "WHATSAPP_VENTAS"]) {
    const active = state.find((row) => row.channel === channel)?.enabledFrom;
    if (active && channel === "WHATSAPP") throw new Error("Canal fuera de la lista permitida");
    console.log(channel, active ? "verificado desde " + active.toISOString() : "manual");
  }
} finally {
  await db.$disconnect();
}
