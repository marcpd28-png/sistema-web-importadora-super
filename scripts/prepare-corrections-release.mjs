// Run on the VPS from the newly built release, before switching PM2.
import { PrismaClient } from "@prisma/client";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const migration = "20261217210000_bot_suggestions";
const db = new PrismaClient();
class ReleaseError extends Error {}
const requireCheck = (ok, message) => {
  if (!ok) throw new ReleaseError(message);
};

function backup(directory, major) {
  const url = new URL(process.env.DATABASE_URL);
  const params = {
    PGHOST: url.hostname, PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)), PGCONNECT_TIMEOUT: "10",
  };
  if (url.searchParams.has("sslmode")) params.PGSSLMODE = url.searchParams.get("sslmode");
  const env = { PATH: process.env.PATH, ...params };
  let prefix = [];
  const local = spawnSync("pg_dump", ["--version"], { encoding: "utf8" });
  if (!(Number(local.stdout?.match(/PostgreSQL\) (\d+)/)?.[1]) >= major)) {
    // The compose installation may have client tools only inside its db container.
    const port = spawnSync("docker", ["port", "importadora-db", "5432/tcp"], { encoding: "utf8" });
    requireCheck(["localhost", "127.0.0.1"].includes(params.PGHOST) &&
      port.stdout?.trim().split("\n").some(line => line.endsWith(":" + params.PGPORT)),
    "No compatible PostgreSQL client or matching compose database.");
    env.PGHOST = "127.0.0.1";
    env.PGPORT = "5432";
    prefix = ["docker", "exec", "-i", ...Object.keys(params).flatMap(k => ["-e", k]), "importadora-db"];
  }

  process.umask(0o077);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const prefixName = process.argv[3] === "--before-receipt-reuse" ? "before-receipt-reuse-" :
    process.argv[3] === "--before-web-presence" ? "before-web-presence-" :
    process.argv[3] === "--before-payment-cards" ? "before-payment-cards-" :
    process.argv[3] === "--before-catalog-hide" ? "before-catalog-hide-" :
    process.argv[3] === "--before-shared-queue" ? "before-shared-queue-" : process.argv[3] === "--before-web-inbox" ? "before-web-inbox-" : "before-corrections-";
  const file = join(directory, prefixName + Date.now() + ".dump");
  function run(args, mode) {
    const fd = openSync(file, mode, 0o600);
    try {
      const [command, ...options] = [...prefix, ...args];
      const result = spawnSync(command, options, {
        env, stdio: mode === "wx" ? ["ignore", fd, "pipe"] : [fd, "ignore", "pipe"],
      });
      requireCheck(result.status === 0, args[0] + " failed. No migration started.");
    } finally {
      closeSync(fd);
    }
  }
  run(["pg_dump", "--no-password", "--format=custom", "--compress=2", "--lock-wait-timeout=10s"], "wx");
  // Decode the whole archive to a discarded SQL stream without connecting to a target.
  run(["pg_restore", "--file=-", "--exit-on-error"], "r");
  requireCheck(statSync(file).size > 0, "Empty backup.");
  console.log("PostgreSQL backup created and decoded successfully on the VPS.");
}

async function prepare() {
  const entries = await db.$queryRaw`SELECT migration_name, finished_at FROM "_prisma_migrations" WHERE rolled_back_at IS NULL`;
  requireCheck(entries.every(row => row.finished_at), "An earlier migration is unresolved.");
  const applied = new Set(entries.map(row => row.migration_name));
  const pending = readdirSync("prisma/migrations", { withFileTypes: true })
    .filter(dir => dir.isDirectory() && !applied.has(dir.name)).map(dir => dir.name);
  requireCheck(pending.every(name => name === migration), "Unexpected pending migration. Deployment stopped.");
  if (pending.length) {
    console.log("Only pending migration:", migration);
    const [info] = await db.$queryRaw`SELECT current_setting('server_version_num')::int / 10000 AS major,
      (to_regclass('"BotSuggestion"') IS NULL AND to_regclass('"BotReplyRule"') IS NOT NULL
        AND to_regclass('"User"') IS NOT NULL) AS ready`;
    requireCheck(info.ready, "Unexpected schema before the suggestions migration.");
    backup(process.argv[2], info.major);
    const deploy = spawnSync("node_modules/.bin/prisma", ["migrate", "deploy"], { stdio: "pipe" });
    requireCheck(deploy.status === 0, "Prisma deploy failed. Check migration state on the VPS.");
  }
  const status = spawnSync("node_modules/.bin/prisma", ["migrate", "status"], { stdio: "pipe" });
  requireCheck(status.status === 0, "Prisma migration history is not up to date.");
  const indexes = await db.$queryRaw`SELECT indexname FROM pg_indexes WHERE schemaname = current_schema()
    AND tablename = 'SuperBotCorrection'`;
  requireCheck(indexes.length >= 4, "Missing corrections indexes.");
  const id = randomUUID();
  const rollback = new Error("Roll back smoke test");
  try {
    await db.$transaction(async tx => {
      const row = await tx.superBotCorrection.create({
        data: { id, channel: "messenger", conversationId: "0", original: "unmatched" },
      });
      requireCheck(row.status === "PENDING", "Invalid initial status.");
      await tx.superBotCorrection.update({ where: { id }, data: { status: "ACCEPTED", activeKey: id } });
      await tx.superBotCorrection.update({ where: { id }, data: { status: "REVOKED", activeKey: null } });
      const group = await tx.botSegment.create({ data: { id, name: id } });
      await tx.botSegmentMember.create({ data: { segmentId: group.id, channel: "messenger", conversationId: "0" } });
      const rule = await tx.botReplyRule.create({
        data: { id, name: id, segmentId: group.id, correctionId: id, channel: "messenger",
          keywords: [id], mode: "exact", text: id, updatedBy: id },
      });
      requireCheck(!rule.enabled && rule.revision === 1, "Invalid draft defaults.");
      const proposal = await tx.botSuggestion.create({
        data: { id, fingerprint: id, channel: "messenger", category: "other", question: id, reply: id },
      });
      requireCheck(proposal.status === "PENDING", "Invalid proposal defaults.");
      await tx.botSuggestion.update({
        where: { id, status: "PENDING" },
        data: { status: "DRAFTED", ruleId: rule.id, reviewedBy: id, reviewedAt: new Date() },
      });
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  }
  requireCheck(!await db.superBotCorrection.findUnique({ where: { id } }), "Rollback failed.");
  requireCheck(!await db.botReplyRule.findUnique({ where: { id } }), "Automation rollback failed.");
  requireCheck(!await db.botSuggestion.findUnique({ where: { id } }), "Suggestion rollback failed.");
  console.log("Prisma up to date. Corrections, automations and suggestions verified with rolled-back writes.");
}

try {
  if (["--before-receipt-reuse", "--before-web-presence", "--before-payment-cards", "--before-web-inbox", "--before-shared-queue", "--before-catalog-hide"].includes(process.argv[3])) {
    // The new server runs migrate deploy at startup, after the old writer stops.
    const [info] = await db.$queryRaw`SELECT current_setting('server_version_num')::int / 10000 AS major,
      to_regclass('"WebHistoryBinding"') IS NOT NULL AND EXISTS (
        SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
        AND table_name = 'Conversation' AND column_name = 'replyPendingSince'
      ) AS ready`;
    requireCheck(info.ready, "Web inbox prerequisites missing. No migration started.");
    backup(process.argv[2], info.major);
  } else {
    await prepare();
  }
} catch (error) {
  // Never send connection details or query contents to public Actions logs.
  console.error(error instanceof ReleaseError ? error.message : "Database preflight failed.");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
