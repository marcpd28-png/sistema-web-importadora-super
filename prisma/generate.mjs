import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const env = { ...process.env };

// On Windows, reuse installed engines only after checking the exact expected
// Prisma engine commit. This avoids an unnecessary network checksum request
// when working offline. Other platforms retain Prisma's standard behavior.
if (process.platform === "win32" && !env.PRISMA_QUERY_ENGINE_LIBRARY && !env.PRISMA_SCHEMA_ENGINE_BINARY) {
  try {
    const dir = dirname(require.resolve("@prisma/engines/package.json"));
    const library = join(dir, "query_engine-windows.dll.node");
    const schema = join(dir, "schema-engine-windows.exe");
    const expected = require("@prisma/engines-version").enginesVersion;
    if (existsSync(library) && existsSync(schema)) {
      const schemaVersion = spawnSync(schema, ["--version"], { encoding: "utf8" });
      if (schemaVersion.status === 0 && schemaVersion.stdout.trim().split(/\s+/).includes(expected) && require(library).version().commit === expected) {
        env.PRISMA_QUERY_ENGINE_LIBRARY = library;
        env.PRISMA_SCHEMA_ENGINE_BINARY = schema;
      }
    }
  } catch {
    // Let Prisma recover missing or mismatched engines using its usual path.
  }
}

const cli = join(dirname(require.resolve("prisma/package.json")), "build", "index.js");
const result = spawnSync(process.execPath, [cli, "generate", ...process.argv.slice(2)], { stdio: "inherit", env });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
