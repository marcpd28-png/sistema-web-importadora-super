import { canManageQuotes, getSession } from "@/lib/auth";
import { privateHeaders, quoteResponse } from "@/lib/erp-quote-document";

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!canManageQuotes(await getSession())) return new Response(null, { status: 403, headers: privateHeaders });
  const { id } = await context.params;
  return quoteResponse(id, new URL(request.url).searchParams.has("download"));
}
