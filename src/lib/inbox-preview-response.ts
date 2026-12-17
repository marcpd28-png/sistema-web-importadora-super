import { createHash } from "node:crypto";
import { socialImagePreview } from "./social-image-preview";

// Only call after checking the session and access to the specific attachment.
// The cache holds image bytes, never authorization decisions.
export async function inboxPreviewResponse(
  request: Request, identity: unknown[], load: () => Promise<Response>,
  reauthorize: () => Promise<boolean>,
) {
  const key = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
  const preview = await socialImagePreview(key, load);
  if (!await reauthorize()) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const headers = new Headers({
    "Content-Type": preview.contentType,
    "Cache-Control": "private, no-cache",
    "Vary": "Cookie",
    "ETag": preview.etag,
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  if (request.headers.get("if-none-match") === preview.etag) return new Response(null, { status: 304, headers });
  headers.set("Content-Length", String(preview.bytes.length));
  return new Response(request.method === "HEAD" ? null : new Uint8Array(preview.bytes), { headers });
}
