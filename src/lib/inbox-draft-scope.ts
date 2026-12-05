import { createHash } from "node:crypto";
import { cookies } from "next/headers";

/** A one-way, domain-separated identifier; never send the session cookie to JS. */
export async function inboxDraftScope() {
  const token = (await cookies()).get("importadora_session")?.value;
  return token ? createHash("sha256").update("inbox-drafts:v1:" + token).digest("hex") : "anonymous";
}
