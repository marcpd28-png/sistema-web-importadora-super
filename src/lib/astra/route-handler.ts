import { z } from "zod";
import { finalizeStoreReply } from "../store-reply-policy";
import { createAstraAssistant } from "./skills";

const schema = z.object({
  message: z.string().trim().min(1).max(1200),
  productContextCode: z.string().max(64).nullish(),
  contextCategorySlug: z.string().max(120).nullish(),
  recentMessages: z.array(z.object({ role: z.enum(["assistant", "user"]), text: z.string().max(4000) })).max(6).optional(),
});

export function createAstraPost(options: Parameters<typeof createAstraAssistant>[0]) {
  const answer = createAstraAssistant(options);
  const headers = { "Cache-Control": "no-store" };
  return async function post(request: Request) {
    const input = schema.safeParse(await request.json().catch(() => null));
    if (!input.success) return Response.json({ error: "Consulta no válida." }, { status: 400 });
    try {
      return Response.json(finalizeStoreReply(await answer(input.data), options.advisorUrl), { headers });
    } catch {
      return Response.json(finalizeStoreReply({ text: "" }, options.advisorUrl), { headers });
    }
  };
}
