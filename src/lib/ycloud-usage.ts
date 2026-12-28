import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { phone, record, type RecordValue } from "./ycloud-events";

const allowance = 1000;

export function monthInLima(now: Date) {
  const local = new Date(now.getTime() - 5 * 3600_000);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  return {
    start: new Date(Date.UTC(year, month, 1, 5)),
    end: new Date(Date.UTC(year, month + 1, 1, 5)),
    label: now.toLocaleDateString("es-PE", { month: "long", timeZone: "America/Lima" }),
  };
}

export function serviceReceipt(payload: RecordValue, sender: string) {
  if (payload.type !== "whatsapp.message.updated" || !sender) return null;
  const msg = record(payload.whatsappMessage);
  const id = msg.id || msg.wamid;
  if (typeof id !== "string" || !id || (msg.from && phone(msg.from) !== sender)) return null;
  if (msg.status !== "delivered" && msg.status !== "read") return null;

  const category = msg.pricingCategory;
  const kind = msg.pricingType;
  const exempt = msg.type === "reaction" || msg.type === "template" || kind === "free_entry_point"
    || (category && category !== "service");
  const pricing = exempt ? "excluded" : kind === "free_customer_service" ? "free"
    : category === "service" && kind === "regular" ? "paid"
    : category === "service" || msg.type ? "estimated" : null;
  if (!pricing) return null;
  const time = msg.deliverTime || msg.sendTime || msg.createTime || payload.createTime;
  const deliveredAt = new Date(typeof time === "string" ? time : Date.now());
  if (!Number.isFinite(deliveredAt.getTime())) return null;
  return {
    id: createHash("sha256").update(sender + ":" + id).digest("hex"),
    sender, deliveredAt, pricing, confirmedTime: Boolean(msg.deliverTime),
  };
}

export async function saveServiceReceipt(payload: RecordValue, sender: string) {
  const receipt = serviceReceipt(payload, phone(sender));
  if (!receipt) return false;
  const { confirmedTime, ...data } = receipt;
  // A subsequent read may omit pricing or delivery time. Keep the confirmed values.
  await prisma.whatsAppDelivery.upsert({
    where: { id: data.id },
    create: data,
    update: {
      ...(data.pricing !== "estimated" ? { pricing: data.pricing } : {}),
      ...(confirmedTime ? { deliveredAt: data.deliveredAt } : {}),
    },
  });
  return true;
}

export function usageRange(sender: string, now: Date, baseline = "") {
  const { start, end, label } = monthInLima(now);
  const [number, cutoff, value] = baseline.split("|");
  const date = new Date(cutoff);
  const used = Number(value);
  const active = number === sender && date >= start && date <= now && Number.isInteger(used) && used >= 0;
  return { start: active ? date : start, end, label, initial: active ? used : 0 };
}

export function summarizeUsage(initial: number, counts: Record<string, number>) {
  const used = counts.paid ? allowance : Math.min(allowance, initial + (counts.free || 0) + (counts.estimated || 0));
  return {
    used, remaining: allowance - used, limit: allowance,
    estimated: !counts.paid && Boolean(initial || counts.estimated),
  };
}

// The saved starting balance also identifies the line when sending is disconnected.
export function usageSender(from?: string, baseline?: string) {
  const active = phone(from);
  if (active) return active;
  const parts = baseline?.split("|");
  if (parts?.length !== 3 || !Number.isFinite(Date.parse(parts[1])) || !/^\d+$/.test(parts[2])) return "";
  return phone(parts[0]);
}

export async function whatsAppUsage(now = new Date()) {
  const from = phone(process.env.YCLOUD_WHATSAPP_FROM);
  const sender = usageSender(from, process.env.YCLOUD_SERVICE_BASELINE);
  if (!sender) return null;
  const quota = await serviceQuota(prisma, sender, now);
  const recent = await prisma.chatMessage.findMany({
    where:{direction:"OUTBOUND",conversation:{channel:"WHATSAPP"},createdAt:{gte:new Date(+now-86400000)},
      status:{in:["failed","sent","delivered","read","accepted"]},metadata:{path:["provider"],equals:"ycloud"}},
    orderBy:[{createdAt:"desc"},{id:"desc"}],select:{status:true,metadata:true},take:50,
  });
  const firstSuccess=recent.findIndex(row=>row.status!=="failed");
  const failures=firstSuccess<0?recent.length:firstSuccess;
  const billing=recent.slice(0,failures).some(row=>record(row.metadata).billingFailure===true);
  return { ...quota, failures, billing, sendingConfigured: Boolean(from && process.env.YCLOUD_API_KEY?.trim()) };
}

async function serviceQuota(db: Prisma.TransactionClient, sender: string, now: Date) {
  const { start, end, label, initial } = usageRange(sender, now, process.env.YCLOUD_SERVICE_BASELINE);
  const [groups, reserved] = await Promise.all([
    db.whatsAppDelivery.groupBy({
      by: ["pricing"], _count: true, where: { sender, deliveredAt: { gte: start, lt: end } },
    }),
    db.chatMessage.count({ where: {
      direction: "OUTBOUND", senderType: "BOT", conversation: { channel: "WHATSAPP" },
      createdAt: { gte: start, lt: end }, status: { in: ["pending", "accepted", "sent", "uncertain"] },
      metadata: { path: ["provider"], equals: "ycloud" },
    } }),
  ]);
  const counts = Object.fromEntries(groups.map(row => [row.pricing, row._count]));
  const usage = summarizeUsage(initial, counts);
  const available = Math.max(0, usage.remaining - reserved);
  return { ...usage, available, botPaused: available === 0, month: label, resetsAt: end.toISOString() };
}

export async function whatsappBotPaused(db: Prisma.TransactionClient = prisma, sender = phone(process.env.YCLOUD_WHATSAPP_FROM)) {
  if (!sender) return process.env.NODE_ENV === "production";
  return (await serviceQuota(db, sender, new Date())).botPaused;
}
