export function quoteDocumentPath(id: string) {
  return "/api/admin/quotes/" + encodeURIComponent(id) + "/document";
}

export function quoteDocumentId(path?: string | null) {
  return path?.match(/^\/api\/admin\/quotes\/([a-zA-Z0-9_-]{1,150})\/document$/)?.[1];
}

export function quoteFilename(number: string) {
  return "Cotizacion-" + number.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) + ".pdf";
}
