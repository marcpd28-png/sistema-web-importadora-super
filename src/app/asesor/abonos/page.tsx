import { redirect } from "next/navigation";
import { canUseMessageCenter, requireAdvisor } from "@/lib/auth";
import { getAdminOrders } from "@/lib/orders-service";
import { parseOrdersFilter } from "@/app/admin/orders/filters";
import { OrdersPanel } from "@/app/admin/orders/orders-panel";

export const metadata = { title: "Abonos por verificar" };

export default async function AdvisorPayments({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireAdvisor();
  if (!canUseMessageCenter(session)) redirect("/asesor");
  const filter = parseOrdersFilter({ ...await searchParams, status: "REVIEW", view: undefined, management: undefined });
  const data = await getAdminOrders({ ...filter, expandReview: true, advisorId: session.userId });
  return <OrdersPanel advisor filter={filter} data={data} />;
}
