import { promises as fs } from "node:fs";
import path from "node:path";
import { matchSimulatorProductImage } from "../src/lib/super-bot-simulator-image-match";
import { createSuperBotService } from "../src/lib/super-bot";
import { prisma } from "../src/lib/prisma";

async function main() {
  const cases = JSON.parse(await fs.readFile(process.argv[2], "utf8")) as Array<{ file: string; expectedCode?: string | null; message?: string }>;
  const results = [];
  for (const item of cases) {
    const started = Date.now();
    const bytes = await fs.readFile(item.file);
    const data = `data:image/${item.file.endsWith(".png") ? "png" : item.file.endsWith(".webp") ? "webp" : "jpeg"};base64,${bytes.toString("base64")}`;
    const diagnostics: unknown[] = [];
    const fetchImpl: typeof fetch = async (url, options) => {
      const request = JSON.parse(String(options?.body)) as { text?: { format?: { name?: string } }; input?: Array<{ content?: Array<{ type: string; text?: string }> }> };
      const response = await fetch(url, options);
      const payload = await response.clone().json();
      diagnostics.push({ stage: request.text?.format?.name, context: request.input?.[0]?.content?.filter(part => part.type === "input_text"), response: { status: payload.status, output_text: payload.output_text, output: payload.output?.filter((part: { type?: string }) => part.type === "message"), usage: payload.usage } });
      return response;
    };
    const match = await matchSimulatorProductImage(data, { enabled: true, fetchImpl, context: { message: item.message || "¿Tiene este producto?" } });
    const answer = createSuperBotService({ matchProductImage: async () => match });
    const reply = await answer({ message: item.message || "¿Tiene este producto?", imageDataUrl: data });
    const result = { file: path.basename(item.file), expectedCode: item.expectedCode, actualCode: match.product?.code ?? null, status: match.status, reason: match.reason, confidence: match.confidence, correct: item.expectedCode === undefined ? null : item.expectedCode ? match.product?.code === item.expectedCode : match.status !== "matched", elapsedMs: Date.now() - started, reply: reply.text };
    results.push(result); console.log(JSON.stringify(result));
    await fs.writeFile(process.argv[3], JSON.stringify(results, null, 2));
    await fs.writeFile(`${process.argv[3]}.${path.basename(item.file)}.diagnostics.json`, JSON.stringify(diagnostics, null, 2));
  }
}
main().catch(error => { console.error(error instanceof Error ? error.name : "Validation failed"); process.exitCode = 1; }).finally(() => prisma.$disconnect());
