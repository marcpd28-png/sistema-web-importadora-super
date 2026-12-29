import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { installUsageRecorder, type Charge } from "./astra-usage";

type Chat = {channel:string;conversationId:string;messageId:string};
const active = new AsyncLocalStorage<Chat>();
const digest = (v:string) => createHash("sha256").update(v).digest("hex");

async function save(id:string, c:Charge, chat?:Chat) {
  await prisma.$executeRaw`INSERT INTO "AstraUsage"
    ("id","channel","conversationId","operation","model","inputTokens","cachedTokens","outputTokens","searches","nanoUsd")
    VALUES (${id},${chat?.channel ?? "CATALOG"},${chat?.conversationId ?? null},${c.operation},${c.model},
      ${c.inputTokens},${c.cachedTokens},${c.outputTokens},${c.searches},${c.nanoUsd})
    ON CONFLICT ("id") DO NOTHING`;
}

export function startMeter() {
  installUsageRecorder(async (charge, requestId) => {
    const chat = active.getStore();
    if (!chat && charge.operation !== "index") return;
    await save("api-"+digest(requestId || randomUUID()),charge,chat);
  });
}

export async function meteredTurn<T>(chat:Chat, task:()=>Promise<T>) {
  // Include rules-only turns in the denominator. A retry is not a new customer message.
  const id = "turn-"+digest(JSON.stringify([chat.channel,chat.conversationId,chat.messageId]));
  try {
    await save(id,{operation:"turn",model:"",inputTokens:0,cachedTokens:0,outputTokens:0,searches:0,nanoUsd:0},chat);
  } catch { console.warn("[astra] No se pudo registrar el turno"); }
  return active.run(chat,task);
}
