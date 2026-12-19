// Run once as the same OS user as the storefront. Never rotate a working key on deploy.
import { createECDH } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

const file = process.env.WEB_PUSH_FILE || path.join(homedir(), ".importadora", "web-push.json");
await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
const pair = createECDH("prime256v1");
do { pair.generateKeys(); } while (pair.getPrivateKey().length !== 32);
const keys = { publicKey: pair.getPublicKey("base64url"), privateKey: pair.getPrivateKey("base64url") };
try {
  await writeFile(file, JSON.stringify(keys), { mode: 0o600, flag: "wx" });
  console.log("Web Push configured.");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.log("Keeping the existing Web Push keys.");
}
