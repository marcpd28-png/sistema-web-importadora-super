import { readDraft } from "@/lib/astra-review-request";

export async function POST(request: Request) {
  return readDraft(request);
}
