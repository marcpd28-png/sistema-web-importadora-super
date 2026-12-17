import { createHash } from "node:crypto";

// Only use after authorizing the conversation. No message data is cached
// across requests. The token covers edits and receipts, not just new ids.
export async function historyPageResponse<T extends { items: unknown[]; hasMore: boolean }>(
  page: T,
  count: () => Promise<number>,
  knownPage: string | null,
) {
  const payload = JSON.stringify(page);
  const version = createHash("sha256").update(payload).digest("base64url");
  const headers = { "Cache-Control": "private, no-store", "X-History-Version": version };
  if (knownPage === version) return new Response(null, { status: 204, headers });
  const total = await count();
  return Response.json({ ...page, total }, { headers });
}
