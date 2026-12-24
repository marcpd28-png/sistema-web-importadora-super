import { z } from "zod";
import { chatOrderCode } from "@/lib/chat-order-code";
import { registerWebOrderQuote } from "@/lib/web-order-erp-quote";
import { quoteResult } from "@/lib/chat-quote-registration";
import { privateHeaders as headers, quoteResponse, quoteForChat } from "@/lib/erp-quote-document";
import { quoteDocumentId } from "@/lib/quote-document";
import { webIdentity } from "@/lib/web-inbox";
import { prisma } from "@/lib/prisma";

export async function POST(request: Request) {
  const origin = URL.parse(request.headers.get("origin") || "");
  const session = z.string().uuid().safeParse(request.headers.get("x-web-session"));
  const number = request.headers.get("x-order-number") || "";
  if (!origin || origin.host !== request.headers.get("host") || !session.success)
    return new Response(null, { status: 403, headers });
  try {
    if (new URL(request.url).searchParams.has("pdf")) {
      const conversationId = webIdentity(session.data, "").conversationId;
      const messageId = request.headers.get("x-quote-message");
      const missing = () => new Response(null, { status: 404, headers });
      if (messageId && messageId.length > 180) return missing();
      if (!messageId && !chatOrderCode.test(number)) return missing();
      const msg = await prisma.chatMessage.findFirst({
        where: {
          ...(messageId ? { id: messageId } : { metadata: { path: ["orderNumber"], equals: number } }),
          conversationId,
          direction: "OUTBOUND",
          messageType: "DOCUMENT",
          status: { in: ["sent", "read"] },
        },
        select: { mediaUrl: true },
      });
      const id = quoteDocumentId(msg?.mediaUrl);
      if (!id || !(await quoteForChat(prisma, { channel: "WEB", conversationId }, id))) return missing();
      return quoteResponse(id, true);
    }
    if (!chatOrderCode.test(number)) return new Response(null, { status: 400, headers });
    const quote = await registerWebOrderQuote(session.data, number);
    if (!quote) return new Response(null, { status: 404, headers });
    const result = quoteResult(quote);
    return Response.json({ status: result.status, number: result.number }, { headers });
  } catch {
    return Response.json({ status: "IN_REVIEW" }, { status: 503, headers });
  }
}
