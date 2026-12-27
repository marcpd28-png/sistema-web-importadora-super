import { QuoteDetailPage } from "@/app/admin/quotes/quote-detail-view";

export const dynamic = "force-dynamic";

type AdminQuoteDetailPageProps = {
  params: Promise<{ id: string }>;
};

export default async function AdminQuoteDetailPage(props: AdminQuoteDetailPageProps) {
  return <QuoteDetailPage {...props} />;
}
