import { join } from "node:path";
import sharp from "sharp";

// Generate the small PWA icon from the same source as /icon.png at build time.
export const dynamic = "force-static";

export async function GET() {
  const icon = await sharp(join(process.cwd(), "src/app/icon.png")).resize(192, 192).png().toBuffer();
  return new Response(new Uint8Array(icon), { headers: { "Content-Type": "image/png" } });
}
