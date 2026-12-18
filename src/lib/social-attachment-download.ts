import { socialInboxApiUrl, SocialInboxError, type SocialAttachment } from "./social-inbox";
import { fetchFilesystemAttachment } from "./social-storage";

function providerAttachmentUrl(value: string) {
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  let api: URL;
  try {
    api = new URL(socialInboxApiUrl());
  } catch {
    throw new SocialInboxError("Revisa la conexión de mensajería.");
  }
  if (api.protocol !== "https:" || api.username || api.password) {
    throw new SocialInboxError("Revisa la conexión de mensajería.");
  }
  const destination = new URL(value, api.origin);
  return destination.origin === api.origin ? destination : null;
}

async function fetchProviderAttachment(source: URL, range: string | null, signal?: AbortSignal) {
  const token = process.env.SOCIAL_INBOX_API_TOKEN;
  if (!token) throw new SocialInboxError("La conexión de mensajería necesita configuración.", 503);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  try {
    return await fetch(source, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, ...(range ? { Range: range } : {}) },
      redirect: "error",
      cache: "no-store",
      signal: signal ?? controller.signal,
    });
  } catch {
    throw new SocialInboxError("El proveedor no pudo entregar el adjunto.", 502);
  } finally {
    clearTimeout(timeout);
  }
}

function storageUrlFromPath(value: string | null | undefined) {
  if (!value) return null;
  const raw = value.trim();
  try {
    const absolute = new URL(raw);
    return absolute.origin === "http://filesystem:9000" && !absolute.username && !absolute.password ? absolute : null;
  } catch {
    // `originPath` is a provider storage key, not a browser URL. Keep it as a
    // path below a fixed origin, rejecting traversal and URL control syntax.
  }
  const path = raw.replace(/^\/+/, "");
  if (!path || path.length > 2048 || /[\\?#\x00-\x1f\x7f]/.test(path)) return null;
  const segments = path.split("/");
  if (!segments.every((segment) => {
    if (!segment) return false;
    try {
      const decoded = decodeURIComponent(segment);
      return decoded !== "." && decoded !== ".." && !decoded.includes("/") && !decoded.includes("\\");
    } catch {
      return false;
    }
  })) return null;
  return new URL(`/${path}`, "http://filesystem:9000");
}

export async function fetchAttachment(file: SocialAttachment, range: string | null, signal?: AbortSignal) {
  const value = file.url?.trim();
  if (value?.startsWith("/") && !value.startsWith("//")) {
    const source = providerAttachmentUrl(value);
    if (!source) throw new SocialInboxError("El proveedor no entregó un enlace descargable para este adjunto.", 404);
    return fetchProviderAttachment(source, range, signal);
  }
  if (value) {
    try {
      const source = new URL(value);
      if (source.origin === "http://filesystem:9000") return fetchFilesystemAttachment(source, range, signal);
    } catch {
      // Fall through to the storage paths returned with the attachment.
    }
  }
  const source = storageUrlFromPath(file.originPath) || storageUrlFromPath(file.thumbnailPath);
  if (!source) throw new SocialInboxError("El proveedor no entregó un enlace descargable para este adjunto.", 404);
  return fetchFilesystemAttachment(source, range, signal);
}
