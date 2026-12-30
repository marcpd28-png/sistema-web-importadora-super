import type { SoldView } from "@/lib/managed-orders";
import type { OrderStatus } from "@prisma/client";
import {methodLabels,type MethodKey} from "@/lib/payment-evidence";

export type OrdersFilter = {
  status: OrderStatus | "all" | "REVIEW";
  incomplete?: boolean;
  proof?: "with" | "without";
  method?: MethodKey;
  management?: "active" | "managed";
  query?: string;
  page?: number;
  view?: SoldView | "history";
  from?: string;
  to?: string;
  month?: string;
};

export const statusLabels = {
  all: "Todos", REVIEW: "Abonos por verificar", PAID: "Pagados", PENDING: "Pendientes",
  SHIPPED: "Enviados", DELIVERED: "Entregados", CANCELED: "Cancelados", FAILED: "Fallidos",
} satisfies Record<OrdersFilter["status"], string>;

export function parseOrdersFilter(params: Record<string, string | string[] | undefined> = {}): OrdersFilter {
  const status = typeof params.status === "string" && Object.hasOwn(statusLabels, params.status)
    ? params.status as OrdersFilter["status"] : "all";
  const page = typeof params.page === "string" ? Number(params.page) : 1;
  if (params.view === "history") {
    return { status: "all", view: "history", page: Number.isSafeInteger(page) && page > 0 ? page : 1,
      from: typeof params.from === "string" ? params.from : "",
      to: typeof params.to === "string" ? params.to : "" };
  }
  if (status === "REVIEW" && (params.view === "sold" || params.view === "astra" || params.view === "unverified")) {
    const month = typeof params.month === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : undefined;
    return { status, view: params.view, month, page: Number.isSafeInteger(page) && page > 0 ? page : 1 };
  }
  const proof = status === "REVIEW" && (params.proof === "with" || params.proof === "without") ? params.proof : undefined;
  const method=status==="REVIEW"&&typeof params.method==="string"&&Object.hasOwn(methodLabels,params.method)
    ?params.method as MethodKey:undefined;
  const incomplete = status === "REVIEW" && params.incomplete === "1";
  const management = status === "REVIEW" && !incomplete && (params.management === "active" || params.management === "managed")
    ? params.management : undefined;
  const query = status === "REVIEW" && typeof params.q === "string" ? params.q.trim().slice(0, 100) : "";
  return { status, page: Number.isSafeInteger(page) && page > 0 ? page : 1, proof,
    ...(incomplete && { incomplete }), ...(method && { method }), ...(management && { management }), ...(query && { query }) };
}

export function ordersHref({ status, proof, page,method,view,month,incomplete,from,to,management,query }: OrdersFilter, id?: string, advisor = false) {
  const params = new URLSearchParams({ status });
  if (view === "history" && !advisor) {
    params.delete("status");
    params.set("view", view);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
  }
  if (status === "REVIEW" && view) {
    params.set("view",view);
    if (month) params.set("month",month);
  }
  if (status === "REVIEW" && incomplete) params.set("incomplete","1");
  if (status === "REVIEW" && proof) params.set("proof", proof);
  if (status === "REVIEW" && method) params.set("method",method);
  if (status === "REVIEW" && query) params.set("q",query);
  if (status === "REVIEW" && management && !advisor && !incomplete) params.set("management", management);
  if (page && page > 1) params.set("page", String(page));
  if (advisor) {
    params.delete("status");
    return "/asesor/abonos" + (params.size ? "?" + params : "");
  }
  return "/admin/orders" + (id ? "/" + encodeURIComponent(id) : "") + "?" + params;
}
