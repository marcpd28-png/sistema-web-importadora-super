import type { Order, Prisma } from "@prisma/client";

// Older simulated orders predate the isTest column. Keep null references
// explicitly: SQL NOT LIKE alone would also discard genuine manual payments.
export const simulatedNumber = "ORD-SIM-";
export const mockCharge = "sim_";
const numberFilter = { startsWith: simulatedNumber };
const chargeFilter = { startsWith: mockCharge.replace("_", "\\_") };
export const realOrders: Prisma.OrderWhereInput = {
  isTest: false,
  AND: [
    { OR: [{ orderNumber: null }, { NOT: { orderNumber: numberFilter } }] },
    { OR: [{ culqiChargeId: null }, { NOT: { culqiChargeId: chargeFilter } }] },
  ],
};

export function isSimulation(order: Pick<Order, "isTest" | "orderNumber" | "culqiChargeId">) {
  return order.isTest || !!order.orderNumber?.startsWith(simulatedNumber) || !!order.culqiChargeId?.startsWith(mockCharge);
}
