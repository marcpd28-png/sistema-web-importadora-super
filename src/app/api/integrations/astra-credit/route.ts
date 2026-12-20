import { prisma } from "@/lib/prisma";
import { creditConfig, signedCredit } from "@/lib/astra-credit";
import { receiveSettlement, SettlementError } from "@/lib/astra-settlement";

export async function POST(request: Request) {
  const config = creditConfig();
  if (!config) return new Response(null, { status: 404 });
  const size = Number(request.headers.get("content-length"));
  if (request.headers.has("origin") || request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
      !Number.isInteger(size) || size < 1 || size > 4096) return new Response(null, { status: 400 });
  const bytes = new Uint8Array(await request.arrayBuffer());
  const credit = bytes.length === size && signedCredit(bytes, request.headers, config);
  if (!credit) return new Response(null, { status: 401 });
  try {
    const result = await receiveSettlement(prisma, credit);
    return Response.json({ result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return new Response(null, { status: error instanceof SettlementError ? 409 : 503 });
  }
}
