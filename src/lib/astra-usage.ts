// Provider metadata only. Do not forward prompts, response text or attachments to the ledger.
type Payload = {
  id?: string; model?: string; service_tier?: string;
  usage?: {input_tokens?:number; prompt_tokens?:number; output_tokens?:number; input_tokens_details?:{cached_tokens?:number}};
  output?: {type:string}[];
};
const valid = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 2147483647;

// Standard rates in nanodollars/token. https://developers.openai.com/api/docs/pricing
export function quoteUsage(body: Payload, fallback: string, operation: string) {
  const model = typeof body.model === "string" ? body.model.slice(0,100) : fallback;
  const usage = body.usage;
  const embed = model === "text-embedding-3-small";
  const input = usage?.input_tokens ?? usage?.prompt_tokens;
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
  const output = usage?.output_tokens ?? (embed ? 0 : undefined);
  const searches = Array.isArray(body.output) ? body.output.filter(x => x?.type === "web_search_call").length : 0;
  let nanoUsd: number | null = null;
  if (valid(input) && valid(cached) && valid(output) && cached <= input &&
      (!body.service_tier || ["default","standard","auto"].includes(body.service_tier))) {
    if (embed) nanoUsd = input * 20;
    if (/^gpt-6\.3-astra(?:-\d{4}-\d{2}-\d{2})?$/.test(model)) {
      const [fresh, read, generated] = input > 272000 ? [16000,800,60000] : [8000,400,40000];
      nanoUsd = (input-cached)*fresh + cached*read + output*generated + searches*10000000;
    }
  }
  return {operation,model,inputTokens:valid(input)?input:0,cachedTokens:valid(cached)?cached:0,
    outputTokens:valid(output)?output:0,searches,nanoUsd};
}

export type Charge = ReturnType<typeof quoteUsage>;
type Recorder = (charge: Charge, requestId?:string) => Promise<void>;
let recorder: Recorder | undefined;
// Installed only by the production draft worker. Simulators and browser code never write.
export function installUsageRecorder(record: Recorder) { recorder = record; }

export async function usageJson(response:Response, operation:string, model:string) {
  const data = await response.json();
  if (recorder) {
    try {
      await recorder(quoteUsage(data, model, operation), response.headers?.get("x-request-id") ||
        (typeof data.id==="string" ? data.id : undefined));
    } catch { console.warn("[astra] No se pudo registrar el consumo"); }
  }
  return data;
}
