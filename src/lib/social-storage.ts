import { request as httpRequest } from "node:http";
import { Readable } from "node:stream";
import { SocialInboxError } from "./social-inbox";

function configuredStorageProxy() {
  const value = process.env.SOCIAL_INBOX_STORAGE_PROXY_URL;
  if (!value) return null;
  let proxy: URL;
  try {
    proxy = new URL(value);
  } catch {
    throw new SocialInboxError("Revisa la configuración de almacenamiento.");
  }
  if (proxy.protocol !== "http:" || proxy.hostname !== "127.0.0.1" || proxy.username || proxy.password) {
    throw new SocialInboxError("Revisa la configuración de almacenamiento.");
  }
  return proxy;
}

export async function fetchFilesystemAttachment(source: URL, range: string | null, signal?: AbortSignal) {
  if (source.origin !== "http://filesystem:9000" || source.username || source.password) {
    throw new SocialInboxError("Origen de archivo no válido.", 400);
  }
  const proxy = configuredStorageProxy();
  if (!proxy) throw new SocialInboxError("El proveedor no entregó un enlace descargable para este adjunto.", 404);

  // The provider signs `filesystem:9000`, which is only resolvable from its
  // Docker network. Keep that Host header while calling the configured local
  // loopback bridge; never accept a host supplied by the browser.
  const destination = new URL(source);
  destination.host = proxy.host;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  try {
    return await new Promise<Response>((resolve, reject) => {
      const request = httpRequest(destination, {
        method: "GET",
        headers: { Host: source.host, ...(range ? { Range: range } : {}) },
        signal: signal ?? controller.signal,
      }, (response) => {
        clearTimeout(timeout);
        const headers = new Headers();
        for (const key of ["content-type", "content-length", "content-range", "accept-ranges"]) {
          const value = response.headers[key];
          if (typeof value === "string") headers.set(key, value);
        }
        resolve(new Response(Readable.toWeb(response) as ReadableStream, { status: response.statusCode || 502, headers }));
      });
      request.once("error", reject);
      request.end();
    });
  } finally {
    clearTimeout(timeout);
  }
}
