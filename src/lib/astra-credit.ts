import { createHmac, timingSafeEqual } from "node:crypto";
import { settlementEvent } from "./astra-settlement";
import type { PaymentDetails } from "./astra-settlement";

type Method = PaymentDetails["method"];
type Receiver = { secret: string; account: string; method?: Method };
const methods: Method[] = ["YAPE", "PLIN", "TRANSFERENCIA"];

function receiver(method?: Method): Receiver | undefined {
  const prefix = method ? "ASTRA_CREDIT_" + method : "ASTRA_CREDIT";
  const secret = process.env[prefix + "_WEBHOOK_SECRET"]?.trim().toLowerCase() ?? "";
  const account = process.env[prefix + "_ACCOUNT"]?.trim();
  if (account && account.length <= 128 && /^[a-f0-9]{64}$/.test(secret) && new Set(secret).size >= 10)
    return { secret, account, method };
}

// Private contract with a merchant-side bank adapter, not a Yape/Plin app
// endpoint. Neither a customer's browser nor the language model has this key.
export function creditConfig(): Receiver[] | undefined {
  // An incomplete split setup must never fall back to the shared key.
  const split = methods.some(m => process.env["ASTRA_CREDIT_" + m + "_ACCOUNT"]?.trim() ||
    process.env["ASTRA_CREDIT_" + m + "_WEBHOOK_SECRET"]?.trim());
  if (!split) {
    const common = receiver();
    return common ? [common] : undefined;
  }
  const configured = methods.map(receiver).filter((r): r is Receiver => !!r);
  if (!configured.length || new Set(configured.map(r => r.secret)).size !== configured.length) return;
  return configured;
}

export function signedCredit(body: Uint8Array, headers: Headers, config: Receiver[], now = Date.now()) {
  const ts = headers.get("x-credit-time") ?? "";
  const sig = headers.get("x-credit-signature") ?? "";
  if (!/^\d{10}$/.test(ts) || Math.abs(now - Number(ts) * 1000) > 300_000 || !/^[0-9a-f]{64}$/.test(sig)) return;
  const signature = Buffer.from(sig, "hex");
  const signer = config.find(r => {
    const expected = createHmac("sha256", Buffer.from(r.secret, "hex")).update(ts + ".").update(body).digest();
    return timingSafeEqual(expected, signature);
  });
  if (!signer) return;
  try {
    const data = settlementEvent.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)));
    if (data.success && data.data.account === signer.account &&
        (!signer.method || data.data.method === signer.method)) return data.data;
  } catch { return; }
}
