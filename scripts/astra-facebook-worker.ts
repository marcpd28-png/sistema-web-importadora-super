import { setTimeout as pause } from "node:timers/promises";
import { prisma } from "../src/lib/prisma";
import { facebookCycle } from "../src/lib/astra-facebook-worker";

async function main() {
  if (process.env.FACEBOOK_COMMENTS_ENABLED === "false" || !process.env.FACEBOOK_COMMENTS_SERVICE_TOKEN ||
      !process.env.SOCIAL_INBOX_API_TOKEN) return;
  let cleanup = 0;
  for (;;) {
    try {
      await facebookCycle();
      if (Date.now() > cleanup) {
        await prisma.facebookAstraDecision.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 86400_000) } } });
        cleanup = Date.now() + 86400_000;
      }
    } catch { console.warn("[astra-facebook] No se completó el ciclo."); }
    await pause(20_000);
  }
}
void main();
