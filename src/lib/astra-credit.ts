import { createHmac, timingSafeEqual } from "node:crypto";
import { settlementEvent } from "./astra-settlement";

// Private contract with a merchant-side bank adapter, not a Yape/Plin app
// endpoint. Neither a customer's browser nor the language model has this key.
export function creditConfig() {
  const secret = process.env.ASTRA_CREDIT_WEBHOOK_SECRET?.trim() ?? "";
  const account = process.env.ASTRA_CREDIT_ACCOUNT?.trim();
  if (account && /^[a-f0-9]{64}$/i.test(secret) && new Set(secret).size >= 10)
    return { secret, account };
}

export function signedCredit(body: Uint8Array, headers: Headers, config: { secret: string; account: string }, now = Date.now()) {
  const ts = headers.get("x-credit-time") ?? "";
  const sig = headers.get("x-credit-signature") ?? "";
  if (!/^\d{10}$/.test(ts) || Math.abs(now - Number(ts) * 1000) > 300_000 || !/^[0-9a-f]{64}$/.test(sig)) return;
  const expected = createHmac("sha256", Buffer.from(config.secret, "hex")).update(ts + ".").update(body).digest();
  if (!timingSafeEqual(expected, Buffer.from(sig, "hex"))) return;
  try {
    const data = settlementEvent.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)));
    if (data.success && data.data.account === config.account) return data.data;
  } catch { return; }
}
