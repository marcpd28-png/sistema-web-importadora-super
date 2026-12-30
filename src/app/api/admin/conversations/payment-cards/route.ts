import { Prisma } from "@prisma/client";
import { canManageMessaging, getMessageCenterSession } from "@/lib/auth";
import { officialCard, readPaymentCard, sheetVersion } from "@/lib/astra-payment-sheet";
import { maxBatchBytes } from "@/lib/payment-card";
import { preparePaymentCards } from "@/lib/payment-card-upload";
import { prisma } from "@/lib/prisma";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin" };
const fail = (error: string, status = 400) => Response.json({ error }, { status, headers });

export async function GET(request: Request) {
  const user = await getMessageCenterSession();
  if (!user) return fail("Sin acceso.", 403);
  const version = new URL(request.url).searchParams.get("version");
  if (version !== null) {
    if (!/^[a-f0-9]{64}$/.test(version)) return fail("Ficha no válida.");
    const card = await readPaymentCard(prisma, version);
    if (!card) return fail("Ficha no disponible.", 404);
    return new Response(new Uint8Array(card.jpeg), { headers: { ...headers, "Content-Type": "image/jpeg" } });
  }
  const cards = await prisma.paymentCard.findMany({
    where: { archivedAt: null }, orderBy: { name: "asc" },
    select: { version: true, name: true, filename: true },
  });
  return Response.json({ official: officialCard, cards, canManage: canManageMessaging(user) }, { headers });
}

export async function POST(request: Request) {
  const user = await getMessageCenterSession();
  if (!user || !canManageMessaging(user)) return fail("Solo administración puede gestionar tarjetas.", 403);
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host"))
    return fail("Origen no autorizado.", 403);
  const size = Number(request.headers.get("content-length"));
  if (!size || size > maxBatchBytes + 64 * 1024) return fail("Máximo 10 MB por carga.", 413);
  const form = await request.formData().catch(() => null);
  if (!form) return fail("Formato no válido.");
  const archive = form.get("archive");
  if (archive !== null) {
    if (typeof archive !== "string" || !/^[a-f0-9]{64}$/.test(archive) || archive === sheetVersion)
      return fail("No se puede retirar esa tarjeta.");
    await prisma.paymentCard.updateMany({ where: { version: archive, archivedAt: null }, data: { archivedAt: new Date() } });
    return Response.json({ ok: true }, { headers });
  }
  let cards;
  try {
    cards = await preparePaymentCards(form, user.userId);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Revisa las imágenes.");
  }
  try {
    // Re-uploading a retired image restores it without changing issued attachments.
    await prisma.$transaction(async tx => {
      for (const card of cards) {
        const restored = await tx.paymentCard.updateMany({
          where: { version: card.version, archivedAt: { not: null } },
          data: { archivedAt: null, name: card.name, filename: card.filename },
        });
        if (!restored.count) await tx.paymentCard.create({ data: card, select: { version: true } });
      }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return fail("Hay nombres o imágenes repetidos. Revisa las tarjetas antes de guardarlas.", 409);
    throw error;
  }
  return Response.json({ version: cards[0].version }, { headers });
}
