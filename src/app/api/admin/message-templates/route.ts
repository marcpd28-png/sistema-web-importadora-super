import { NextResponse } from "next/server";
import { getMessageCenterSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getMessageCenterSession();
  if (!session) return NextResponse.json({ error: "No autorizado." }, { status: 403 });

  const templates = await prisma.messageTemplate.findMany({
    where: { isActive: true },
    orderBy: [{ category: "asc" }, { name: "asc" }],
    select: { id: true, name: true, content: true, category: true },
  });
  return NextResponse.json({ templates }, { headers: { "Cache-Control": "no-store" } });
}
