import { spawn } from "node:child_process";
import process from "node:process";

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const schedulerSetting =
  process.env.ERP_SYNC_SCHEDULER_ENABLED?.trim().toLowerCase();
const schedulerEnabled = process.env.ERP_SYNC_EXTERNAL !== "1" && !["0", "false", "no", "off"].includes(
  schedulerSetting ?? "",
);
const webScript = process.argv[2]?.trim() || "start:web";
const children = [];
let shuttingDown = false;

function startScript(script, command, args) {
  const child = spawn(command, args, {
    detached: process.platform !== "win32",
    env: process.env,
    stdio: "inherit",
  });

  children.push(child);
  child.once("exit", (code, signal) => {
    if (shuttingDown) {
      return;
    }

    const reason = signal ? `señal ${signal}` : `código ${code ?? 1}`;
    console.error(`[production] ${script} terminó (${reason}).`);
    if (script === "astra-drafts" || script === "astra-facebook") {
      if (script === "astra-facebook" && code === 0) return;
      // The storefront must stay available if a draft provider is down.
      children.splice(children.indexOf(child), 1);
      setTimeout(() => {
        if (!shuttingDown) startScript(script, command, args);
      }, 15000).unref();
      return;
    }
    shutdown(code ?? 1);
  });

  return child;
}

function terminateChild(child, signal) {
  if (child.killed) {
    return;
  }

  try {
    if (process.platform !== "win32" && child.pid) {
      process.kill(-child.pid, signal);
      return;
    }
  } catch {
    // El proceso o su grupo puede haber terminado entre el chequeo y la señal.
  }

  try {
    child.kill(signal);
  } catch {
    // El proceso puede haber terminado mientras se apagaba el supervisor.
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  for (const child of children) {
    terminateChild(child, "SIGTERM");
  }

  const forceTimer = setTimeout(() => {
    for (const child of children) {
      terminateChild(child, "SIGKILL");
    }
  }, 5_000);
  forceTimer.unref();

  Promise.all(
    children.map(
      (child) =>
        new Promise((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) {
            resolve();
            return;
          }

          child.once("exit", resolve);
        }),
    ),
  ).finally(() => {
    process.exit(exitCode);
  });
}

process.once("SIGINT", () => shutdown(0));
process.once("SIGTERM", () => shutdown(0));

if (webScript === "start:web") {
  startScript(webScript, process.execPath, ["prisma/start-web.mjs"]);
  startScript("astra-drafts", process.execPath,
    ["--env-file=.env", "--import", "tsx", "scripts/astra-draft-worker.ts"]);
  startScript("astra-facebook", process.execPath,
    ["--env-file=.env", "--import", "tsx", "scripts/astra-facebook-worker.ts"]);
} else {
  startScript(webScript, npmCommand, ["run", webScript]);
}

if (schedulerEnabled) {
  startScript("sync:facturador-scheduler", process.execPath, ["--import", "tsx", "prisma/erp-sync-scheduler.ts"]);
} else {
  console.log("[production] Scheduler ERP deshabilitado por configuración.");
}
