import { QuotesListPage } from "@/app/admin/quotes/quote-list-view";

export const dynamic = "force-dynamic";

type AdminQuotesPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function AdminQuotesPage(props: AdminQuotesPageProps) {
  return <QuotesListPage {...props} />;
}
