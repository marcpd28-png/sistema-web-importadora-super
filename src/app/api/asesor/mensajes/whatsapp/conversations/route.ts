export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ error: "Este canal fue retirado del Centro de Mensajes." }, { status: 410 });
}
