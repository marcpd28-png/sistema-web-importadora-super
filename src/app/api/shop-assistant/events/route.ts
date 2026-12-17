import { z } from "zod";
import { subscribeWebChat } from "@/lib/web-chat";
import { webIdentity } from "@/lib/web-inbox";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = z.string().uuid().safeParse(request.headers.get("x-web-session"));
  if (!session.success) return new Response(null, { status: 400 });
  const { conversationId } = webIdentity(session.data, "");
  const ping = new TextEncoder().encode("data: refresh\n\n");
  let close: () => void = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      function wake() {
        if (!closed) {
          try { controller.enqueue(ping); } catch { close(); }
        }
      }
      const unsubscribe = subscribeWebChat(conversationId, wake);
      const heartbeat = setInterval(wake, 20000);
      const lifetime = setTimeout(() => close(), 300000);
      close = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        clearInterval(heartbeat);
        clearTimeout(lifetime);
        request.signal.removeEventListener("abort", close);
        try { controller.close(); } catch { /* disconnected */ }
      };
      if (request.signal.aborted) return close();
      request.signal.addEventListener("abort", close, { once: true });
      wake();
    },
    cancel() { close(); },
  });
  return new Response(stream, { headers: {
    "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no",
  } });
}
