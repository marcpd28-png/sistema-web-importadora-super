import AstraWeb from "./chat";
import { assistantViewport } from "@/components/catalog/assistant-storefront";

export const dynamic = "force-dynamic";
export const viewport = assistantViewport;
export const metadata = { robots: { index: false, follow: false } };

export default function Page() {
  return <AstraWeb />;
}
