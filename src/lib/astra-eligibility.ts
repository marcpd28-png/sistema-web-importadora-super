import type { Prisma } from "@prisma/client";
import { BLOCKED_PUBLIC_PRODUCT_CODES } from "./public-product-blocklist";

// Inactive in the ERP record, list and POS check on 2026-12-20.
// A different SKU ("BT454." with a period) is a different model.
// Scope these holds to Astra and chat orders, never rewrite ERP stock/prices.
export const inactiveCodes = ["BT454", "CC06", "N2052"];
export const reviewPrices = ["AM52", "O352-AZUL", "O352-VERDE"];
export const salesGuard: Prisma.ProductWhereInput = {
  NOT: {
    OR: [
      { code: { in: [...inactiveCodes, ...BLOCKED_PUBLIC_PRODUCT_CODES] } },
      { code: { in: reviewPrices }, unitPrice: { lte: 1 } },
    ],
  },
};
export const reviewNotice =
  "Necesito validar este código con la tienda antes de cotizar. ¿Te muestro otras opciones disponibles?";
export const mentionsInactive = (s: string) => /\b(?:bt454|cc06|n2052)\b/i.test(s);
