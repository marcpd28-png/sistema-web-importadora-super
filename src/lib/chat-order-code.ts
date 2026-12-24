// The public code identifies a sale, never a session, receipt or authorization.
// Existing orders retain their exact original code.
export const chatOrderPattern = "P(?:-[A-F0-9]{10}|(?!000)[0-9]{3}|[1-9][0-9]{3,9})";
export const chatOrderCode = new RegExp("^" + chatOrderPattern + "$");
export const chatOrderHeading = new RegExp("^Pedido (" + chatOrderPattern + ")\\n");

export function chatOrderReferences(text: string) {
  return [...new Set(text.toUpperCase().match(new RegExp("\\b"+chatOrderPattern+"\\b","g")) ?? [])];
}

export function formatChatOrder(serial: number) {
  if (!Number.isSafeInteger(serial) || serial < 1 || serial > 2147483647) throw new Error("Número de pedido inválido");
  return "P" + String(serial).padStart(3,"0");
}
