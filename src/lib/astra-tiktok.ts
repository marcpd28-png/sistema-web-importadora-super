import { createHash, randomBytes, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";

// Private operator credentials are outside the public application tree and the image index.
const root = () => process.env.ASTRA_VIDEO_AUTH_DIR || "/home/IMPORTADORA-media/astra-video-auth";
export const home = "https://tiendavirtualsuper.com";
export const callback = home + "/api/admin/astra-tiktok";
const keys = z.object({ client_key: z.string().trim().min(5).max(200), client_secret: z.string().trim().min(8).max(300) });
export const slotSchema = z.enum(["tt1","tt2"]);
type Slot = z.infer<typeof slotSchema>;
const auth = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1), open_id: z.string().min(1),
  expires_in: z.number().positive(), scope: z.string() });
const stateKey = (value: string) => createHash("sha256").update(value).digest("hex");
const appPath = () => path.join(root(), "app.json");
const tokenPath = (slot: Slot) => path.join(root(), slot + ".json");
async function get(file: string) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); }
  catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
}
async function install(file: string, value: unknown, replace = false) {
  await fs.mkdir(root(), { recursive: true, mode: 0o700 });
  const temp = path.join(root(), randomUUID() + ".tmp");
  await fs.writeFile(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
  try {
    if (replace) await fs.rename(temp, file);
    else await fs.link(temp, file);
  } finally { await fs.unlink(temp).catch(() => {}); }
}
export async function tiktokStatus() {
  const [app, first, second] = await Promise.all([get(appPath()), get(tokenPath("tt1")), get(tokenPath("tt2"))]);
  return { configured: !!app, tt1: !!first, tt2: !!second, callback };
}
export async function setTikTokApp(input: unknown) {
  await install(appPath(), keys.parse(input));
}
export async function startTikTok(user: string, slot: Slot) {
  const app = keys.parse(await get(appPath()));
  const state = randomBytes(32).toString("hex");
  const proof = randomBytes(32).toString("hex");
  const id = stateKey(user);
  await install(path.join(root(), id + ".state"), { stamp: Date.now(), slot, hash: stateKey(state + proof) }, true);
  const fields = new URLSearchParams({ client_key: app.client_key, scope: "video.list", response_type: "code", redirect_uri: callback, state });
  return { proof, url: "https://www.tiktok.com/v2/auth/authorize/?" + fields.toString() };
}
export async function finishTikTok(user: string, state: string, proof: string, code: string, http = fetch) {
  if (!/^[a-f0-9]{64}$/.test(state) || !/^[a-f0-9]{64}$/.test(proof) || !code || code.length > 2000) return false;
  const file = path.join(root(), stateKey(user) + ".state");
  const flow = await get(file);
  if (!flow || flow.hash !== stateKey(state + proof) || Date.now() - flow.stamp > 600_000) return false;
  const slot = slotSchema.parse(flow.slot);
  await fs.unlink(file);
  const app = keys.parse(await get(appPath()));
  const response = await http("https://open.tiktokapis.com/v2/oauth/token/", { method: "POST", redirect: "error",
    signal: AbortSignal.timeout(12000), cache: "no-store", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...app, grant_type: "authorization_code", code, redirect_uri: callback }) });
  if (!response.ok) return false;
  const token = auth.parse(await response.json());
  if (!token.scope.split(/[\s,]+/).includes("video.list")) return false;
  const lock = path.join(root(), "accounts.lock");
  const handle = await fs.open(lock, "wx", 0o600);
  try {
    const current = await get(tokenPath(slot));
    const other = await get(tokenPath(slot === "tt1" ? "tt2" : "tt1"));
    if (other?.open_id === token.open_id || (current && current.open_id !== token.open_id)) return false;
    await install(tokenPath(slot), { ...token, expires: Math.floor(Date.now() / 1000) + token.expires_in }, true);
    return true;
  } finally { await handle.close(); await fs.unlink(lock); }
}
