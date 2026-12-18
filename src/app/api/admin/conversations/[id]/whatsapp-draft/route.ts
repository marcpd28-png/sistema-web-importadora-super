import { readDraft } from "@/lib/astra-review-request";

// Older open tabs must use the same private queue as the shared composer.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return readDraft(request, (await params).id);
}
