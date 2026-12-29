import { requireMessagingOwner } from "@/lib/auth";
import type { Metadata } from "next";
import { getAdminOrders } from "@/lib/orders-service";
import { parseOrdersFilter } from "./filters";
import { SoldPanel } from "./sold-panel";
import { SalesHistory } from "./sales-history";
import { OrdersPanel } from "./orders-panel";

export const metadata: Metadata = { title: "Pedidos | Importadora Super" };

export default async function AdminOrdersPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireMessagingOwner();
  const filter = parseOrdersFilter(await searchParams);
  if (filter.view === "history") return <SalesHistory filter={filter} />;
  if (filter.view) return <SoldPanel view={filter.view} month={filter.month} page={filter.page} />;
  const data = await getAdminOrders({ ...filter, expandReview: filter.status === "REVIEW" });
  return <OrdersPanel filter={filter} data={data} />;
}
