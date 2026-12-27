import type { Metadata } from "next";
import { getAdminOrders } from "@/lib/orders-service";
import { parseOrdersFilter } from "./filters";
import { OrdersPanel } from "./orders-panel";

export const metadata: Metadata = { title: "Pedidos | Importadora Super" };

export default async function AdminOrdersPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const filter = parseOrdersFilter(await searchParams);
  const data = await getAdminOrders({ ...filter, expandReview: filter.status === "REVIEW" });
  return <OrdersPanel filter={filter} data={data} />;
}
