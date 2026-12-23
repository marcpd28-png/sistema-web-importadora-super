import { createHash } from "node:crypto";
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

export async function whatsAppUsage(now = new Date()) {
  const sender = phone(process.env.YCLOUD_WHATSAPP_FROM);
  if (!sender) return null;
  const { start, end, label, initial } = usageRange(sender, now, process.env.YCLOUD_SERVICE_BASELINE);
  const groups = await prisma.whatsAppDelivery.groupBy({
    by: ["pricing"], _count: true, where: { sender, deliveredAt: { gte: start, lt: end } },
  });
  const counts = Object.fromEntries(groups.map(row => [row.pricing, row._count]));
  const recent = await prisma.chatMessage.findMany({
    where:{direction:"OUTBOUND",conversation:{channel:"WHATSAPP"},createdAt:{gte:new Date(+now-86400000)},
      status:{in:["failed","sent","delivered","read","accepted"]},metadata:{path:["provider"],equals:"ycloud"}},
    orderBy:[{createdAt:"desc"},{id:"desc"}],select:{status:true,metadata:true},take:50,
  });
  const firstSuccess=recent.findIndex(row=>row.status!=="failed");
  const failures=firstSuccess<0?recent.length:firstSuccess;
  const billing=recent.slice(0,failures).some(row=>record(row.metadata).billingFailure===true);
  return { ...summarizeUsage(initial, counts), month: label, resetsAt: end.toISOString(), failures,billing };
}
