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

export type Charge = ReturnType<typeof quoteUsage> & {httpStatus?:number;durationMs?:number};
type Recorder = (charge: Charge, requestId?:string) => Promise<void>;
let recorder: Recorder | undefined;
// Installed only by the production draft worker. Simulators and browser code never write.
type ReadMemo = () => Map<string, Promise<unknown>> | undefined;
let readMemo:ReadMemo|undefined;
export function installUsageRecorder(record: Recorder, memo?:ReadMemo) { recorder = record; readMemo=memo; }

// Never share a model result between customers, messages or retries.
export function oncePerTurn<T>(key:string, run:()=>Promise<T>):Promise<T> {
  const memo=readMemo?.();
  if (!memo) return run();
  const existing=memo.get(key);
  if (existing) return existing as Promise<T>;
  const pending=run().catch(error=>{memo.delete(key); throw error;});
  memo.set(key,pending);
  return pending;
}

const starts=new WeakMap<Response,number>();
async function recordCall(data:Payload, operation:string, model:string, response?:Response, start?:number) {
  if (!recorder) return;
  try {
    await recorder({...quoteUsage(data,model,operation),httpStatus:response?.status??0,
      durationMs:start===undefined?undefined:Math.max(0,Date.now()-start)},
      response?.headers?.get("x-request-id") || (typeof data.id==="string" ? data.id : undefined));
  } catch { console.warn("[astra] No se pudo registrar el consumo"); }
}

export function usageFetch(http:typeof fetch, operation:string, model:string):typeof fetch {
  if (!recorder) return http;
  return async (url,options)=>{
    const start=Date.now();
    let response:Response;
    try { response=await http(url,options); }
    catch(error) { await recordCall({},operation,model,undefined,start); throw error; }
    if (response.ok) starts.set(response,start);
    else await recordCall({},operation,model,response,start);
    return response;
  };
}

export async function usageJson(response:Response, operation:string, model:string) {
  const data = await response.json().catch(async error=>{
    await recordCall({},operation,model,response,starts.get(response));
    throw error;
  });
  await recordCall(data??{},operation,model,response,starts.get(response));
  return data;
}
