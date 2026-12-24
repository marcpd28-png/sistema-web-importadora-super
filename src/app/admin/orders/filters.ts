import type { OrderStatus } from "@prisma/client";

export type OrdersFilter = {
  status: OrderStatus | "all" | "REVIEW";
  proof?: "with" | "without";
  page?: number;
};

export const statusLabels = {
  all: "Todos", REVIEW: "Abonos por verificar", PAID: "Pagados", PENDING: "Pendientes",
  SHIPPED: "Enviados", DELIVERED: "Entregados", CANCELED: "Cancelados", FAILED: "Fallidos",
} satisfies Record<OrdersFilter["status"], string>;

export function parseOrdersFilter(params: Record<string, string | string[] | undefined> = {}): OrdersFilter {
  const status = typeof params.status === "string" && Object.hasOwn(statusLabels, params.status)
    ? params.status as OrdersFilter["status"] : "all";
  const page = typeof params.page === "string" ? Number(params.page) : 1;
  const proof = status === "REVIEW" && (params.proof === "with" || params.proof === "without") ? params.proof : undefined;
  return { status, page: Number.isSafeInteger(page) && page > 0 ? page : 1, proof };
}

export function ordersHref({ status, proof, page }: OrdersFilter, id?: string) {
  const params = new URLSearchParams({ status });
  if (status === "REVIEW" && proof) params.set("proof", proof);
  if (page && page > 1) params.set("page", String(page));
  return "/admin/orders" + (id ? "/" + encodeURIComponent(id) : "") + "?" + params;
}
