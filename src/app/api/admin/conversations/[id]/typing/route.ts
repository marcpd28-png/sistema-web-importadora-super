// Retired endpoint. Discard requests without reading or persisting their contents.
export function POST() {
  return new Response(null, { status: 410 });
}
