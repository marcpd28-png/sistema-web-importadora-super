export const dynamic = "force-dynamic";

// Retired channel: do not parse, retain, or enqueue inbound payloads.
export async function POST() {
  return Response.json({ received: true, processed: false, retired: true });
}
