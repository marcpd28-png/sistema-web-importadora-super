import { loadEnvConfig } from "@next/env";
import {
  FacturadorApiError,
  FacturadorClient,
  getFacturadorConfig,
} from "../src/lib/facturador/client";
import {
  ErpSyncAlreadyRunningError,
  ErpSyncCancelledError,
  parseFacturadorSyncMode,
  syncFacturadorProducts,
  type FacturadorSyncMode,
} from "../src/lib/facturador/sync";
import { refreshErpProductImages } from "../src/lib/product-image-refresh";
import { prisma } from "../src/lib/prisma";
import { readFile, realpath, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

loadEnvConfig(process.cwd());

type SchedulerConfig = {
  enabled: boolean;
  fullComplete: boolean;
  timeZone: string;
  stockEveryMinutes: number;
  stockPriceEveryMinutes: number;
  fullEveryMinutes: number;
  windowPages: number;
  throttleCooldownMinutes: number;
  imageBatchSize: number;
  imageConcurrency: number;
};

type SchedulerState = {
  lastTick?: number;
  stockPage: number;
  stockPricePage: number;
  fullPage: number;
  imageCursorCode: string | null;
  lastKnownPage: number | null;
  lastPageProbedAt: number | null;
  cooldownUntil: number | null;
};

type SchedulerMode = FacturadorSyncMode | null;

const workerHome = process.env.ERP_WORKER_HOME;
const STATE_FILE = join(workerHome || process.cwd(), ".erp-sync-scheduler-state.json");

function parsePositiveInt(value: string | undefined, fallback: number) {
  const parsed = Number(value ?? fallback);

  if (Number.isInteger(parsed) && parsed > 0) {
    return parsed;
  }

  return fallback;
}

function parseIntervalMinutes(value: string | undefined, fallback: number) {
  const parsed = Number(value ?? fallback);

  if (Number.isInteger(parsed) && parsed >= 0) {
    return parsed;
  }

  return fallback;
}

function parseBoolean(value: string | undefined, fallback: boolean) {
  if (value === undefined) {
    return fallback;
  }

  const normalized = value.trim().toLowerCase();

  if (["1", "true", "yes", "on"].includes(normalized)) {
    return true;
  }

  if (["0", "false", "no", "off"].includes(normalized)) {
    return false;
  }

  return fallback;
}

function getSchedulerConfig(): SchedulerConfig {
  return {
    enabled: parseBoolean(process.env.ERP_SYNC_SCHEDULER_ENABLED, true),
    fullComplete: parseBoolean(process.env.ERP_SYNC_FULL_COMPLETE, false),
    timeZone: process.env.ERP_SYNC_SCHEDULER_TIME_ZONE?.trim() || "America/Lima",
    stockEveryMinutes: parseIntervalMinutes(process.env.ERP_SYNC_STOCK_EVERY_MINUTES, 1),
    stockPriceEveryMinutes: parseIntervalMinutes(process.env.ERP_SYNC_PRICE_EVERY_MINUTES, 1),
    fullEveryMinutes: parseIntervalMinutes(process.env.ERP_SYNC_FULL_EVERY_MINUTES, 60),
    windowPages: parsePositiveInt(process.env.ERP_SYNC_WINDOW_PAGES, 10),
    throttleCooldownMinutes: parsePositiveInt(
      process.env.ERP_SYNC_THROTTLE_COOLDOWN_MINUTES,
      10,
    ),
    imageBatchSize: parsePositiveInt(process.env.ERP_IMAGE_CHECK_BATCH_SIZE, 100),
    imageConcurrency: parsePositiveInt(process.env.ERP_IMAGE_CHECK_CONCURRENCY, 10),
  };
}

function defaultState(): SchedulerState {
  return {
    stockPage: 1,
    stockPricePage: 1,
    fullPage: 1,
    imageCursorCode: null,
    lastKnownPage: null,
    lastPageProbedAt: null,
    cooldownUntil: null,
  };
}

async function loadSchedulerState() {
  try {
    const raw = await readFile(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<SchedulerState>;

    return {
      ...defaultState(),
      ...parsed,
      stockPage: parsePositiveInt(String(parsed.stockPage ?? 1), 1),
      stockPricePage: parsePositiveInt(String(parsed.stockPricePage ?? 1), 1),
      fullPage: parsePositiveInt(String(parsed.fullPage ?? 1), 1),
      imageCursorCode:
        typeof parsed.imageCursorCode === "string" && parsed.imageCursorCode
          ? parsed.imageCursorCode
          : null,
      lastKnownPage:
        parsed.lastKnownPage === null || parsed.lastKnownPage === undefined
          ? null
          : Number(parsed.lastKnownPage),
      lastPageProbedAt:
        parsed.lastPageProbedAt === null || parsed.lastPageProbedAt === undefined
          ? null
          : Number(parsed.lastPageProbedAt),
      cooldownUntil:
        parsed.cooldownUntil === null || parsed.cooldownUntil === undefined
          ? null
          : Number(parsed.cooldownUntil),
    } satisfies SchedulerState;
  } catch {
    return defaultState();
  }
}

async function saveSchedulerState(state: SchedulerState) {
  const temp = STATE_FILE + "." + process.pid;
  await writeFile(temp, JSON.stringify(state, null, 2), { mode: 0o600 });
  await rename(temp, STATE_FILE);
}

function getTimePartsInTimeZone(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);

  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);

  return {
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
  };
}

function resolveDueMode(config: SchedulerConfig, date: Date): SchedulerMode {
  const { hour, minute, totalMinutes } = getTimePartsInTimeZone(date, config.timeZone);

  // Reconciliación completa diaria a la medianoche (00:00)
  if (hour === 0 && minute === 0) {
    return "FULL";
  }

  // Fallbacks de polling opcionales en minutos específicos
  if (config.fullEveryMinutes > 0 && totalMinutes % config.fullEveryMinutes === 0) {
    return "FULL";
  }

  if (config.stockPriceEveryMinutes > 0 && totalMinutes % config.stockPriceEveryMinutes === 0) {
    return "STOCK_PRICE";
  }

  if (config.stockEveryMinutes > 0 && totalMinutes % config.stockEveryMinutes === 0) {
    return "STOCK_ONLY";
  }

  return null;
}

function getModeLabel(mode: FacturadorSyncMode) {
  if (mode === "STOCK_ONLY") {
    return "solo stock";
  }

  if (mode === "STOCK_PRICE") {
    return "stock/precio";
  }

  if (mode === "NEW_ONLY") {
    return "solo nuevos";
  }

  if (mode === "INCREMENTAL") {
    return "incremental";
  }

  return "completa";
}

function getTickDelayMs(date: Date) {
  return 60_000 - (date.getSeconds() * 1000 + date.getMilliseconds());
}

function isThrottleError(error: unknown) {
  return (
    error instanceof FacturadorApiError &&
    (error.status === 429 ||
      (error.status === 500 && /ThrottleRequests|Too Many Attempts/i.test(error.message)))
  );
}

function extractLastPage(payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const meta = record.meta;

  if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
    return null;
  }

  const lastPage = (meta as Record<string, unknown>).last_page;

  if (typeof lastPage === "number" && Number.isInteger(lastPage) && lastPage > 0) {
    return lastPage;
  }

  if (typeof lastPage === "string") {
    const parsed = Number(lastPage);

    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }

  return null;
}

async function probeLastPage(client: FacturadorClient) {
  const payload = await client.request("/items/records", {
    query: { page: 1 },
    retry: false,
  });

  return extractLastPage(payload);
}

function getCursorKey(mode: FacturadorSyncMode) {
  if (mode === "STOCK_PRICE") {
    return "stockPricePage" as const;
  }

  if (mode === "FULL") {
    return "fullPage" as const;
  }

  return "stockPage" as const;
}

function advanceCursor(cursor: number, windowPages: number, lastKnownPage: number | null) {
  const next = cursor + windowPages;

  if (lastKnownPage && Number.isInteger(lastKnownPage) && lastKnownPage > 0) {
    return next > lastKnownPage ? 1 : next;
  }

  return next;
}

async function runSync(
  mode: FacturadorSyncMode,
  config: SchedulerConfig,
  state: SchedulerState,
  resumeId?: string,
) {
  const cursorKey = getCursorKey(mode);
  const cursor = state[cursorKey];
  const baseConfig = getFacturadorConfig();
  const baseClient = new FacturadorClient(baseConfig);

  let lastKnownPage = state.lastKnownPage;
  const runCompleteFull = mode === "FULL" && config.fullComplete;

  const shouldProbeLastPage =
    !lastKnownPage ||
    !state.lastPageProbedAt ||
    Date.now() - state.lastPageProbedAt >= 6 * 60 * 60 * 1000;

  // Complete jobs read their own pagination. A resumed window must run even
  // if the optional first-page probe is unavailable.
  if (shouldProbeLastPage && !resumeId && !runCompleteFull) {
    try {
      const probedLastPage = await probeLastPage(baseClient);
      if (probedLastPage) {
        lastKnownPage = probedLastPage;
        state.lastPageProbedAt = Date.now();
      }
    } catch (error) {
      if (isThrottleError(error)) {
        state.cooldownUntil = Date.now() + config.throttleCooldownMinutes * 60_000;
        await saveSchedulerState(state);
        console.error(
          `[ERP scheduler] Throttle detectado al sondear la página 1. Enfriando durante ${config.throttleCooldownMinutes} minutos.`,
        );
        return;
      }

      console.error("[ERP scheduler] No se pudo consultar la paginación. Se reintentará en el próximo ciclo.");
      return;
    }
  }

  const pageWindow = Math.max(1, config.windowPages);
  const effectiveClient = runCompleteFull
    ? new FacturadorClient({
        ...baseConfig,
        startProductPage: 1,
        maxProductPages: null,
      })
    : new FacturadorClient({
        ...baseConfig,
        startProductPage: cursor,
        maxProductPages: pageWindow,
        productPageConcurrency: 1,
        productPageDelayMs: 2000,
        maxRetries: 3,
        retryDelayMs: 10_000,
      });

  const startedAt = new Date();
  console.log(
    runCompleteFull
      ? `[ERP scheduler] Iniciando sync completa total desde página 1${lastKnownPage ? ` de ${lastKnownPage}` : ""} a las ${startedAt.toISOString()}`
      : `[ERP scheduler] Iniciando sync ${getModeLabel(mode)} en página ${cursor}${lastKnownPage ? ` de ${lastKnownPage}` : ""} a las ${startedAt.toISOString()}`,
  );

  try {
    const summary = await syncFacturadorProducts({
      client: effectiveClient,
      trigger: "AUTOMATIC",
      syncMode: mode,
      worker: workerHome ? { resumeId } : undefined,
    });

    state[cursorKey] = runCompleteFull
      ? 1
      : advanceCursor(cursor, pageWindow, lastKnownPage);
    state.lastKnownPage = runCompleteFull ? null : lastKnownPage;
    state.cooldownUntil = null;
    await saveSchedulerState(state);

    console.log(
      `[ERP scheduler] Sync ${getModeLabel(mode)} completada. Recibidos=${summary.fetched} Creados=${summary.created} Actualizados=${summary.updated} Omitidos=${summary.skipped.length}`,
    );
  } catch (error) {
    if (error instanceof ErpSyncAlreadyRunningError) {
      console.log(`[ERP scheduler] Sync ${getModeLabel(mode)} omitida: ya había una ejecución en curso.`);
      return;
    }

    if (error instanceof FacturadorApiError) {
      if (isThrottleError(error)) {
        state.cooldownUntil = Date.now() + config.throttleCooldownMinutes * 60_000;
        await saveSchedulerState(state);
        console.error(
          `[ERP scheduler] Throttle detectado. Enfriando durante ${config.throttleCooldownMinutes} minutos.`,
        );
      }

      console.error(
        `[ERP scheduler] ERP respondió HTTP ${error.status} durante sync ${getModeLabel(mode)}:`,
        error.message,
      );
      return;
    }

    console.error(`[ERP scheduler] Error en sync ${getModeLabel(mode)}:`, error);
  }
}

async function runImageRefresh(
  config: SchedulerConfig,
  state: SchedulerState,
) {
  try {
    const result = await refreshErpProductImages({
      afterCode: state.imageCursorCode,
      batchSize: config.imageBatchSize,
      concurrency: config.imageConcurrency,
    });
    state.imageCursorCode = result.nextCursor;
    await saveSchedulerState(state);

    console.log(
      `[ERP scheduler] Imágenes verificadas=${result.checked} Actualizadas=${result.refreshed} Metadatos=${result.metadataUpdated} Errores=${result.errors}`,
    );
  } catch (error) {
    console.error("[ERP scheduler] Error al verificar imágenes:", error);
  }
}

// systemd holds an exclusive flock for the lifetime of this process. A managed
// RUNNING row is either a new admin request or our own interrupted job. CLI
// jobs and non-worker installations are never picked up by this worker.
async function runPending(config: SchedulerConfig, state: SchedulerState) {
  const job = await prisma.erpSyncLog.findFirst({
    where: { status: "RUNNING", managedByWorker: true, cancelRequestedAt: null },
    select: { id: true, trigger: true, syncMode: true, source: true },
  });
  if (!job) return false;
  if (state.cooldownUntil && Date.now() < state.cooldownUntil) return false;
  if (job.source !== getFacturadorConfig().source) {
    await prisma.erpSyncLog.updateMany({
      where: { id: job.id, status: "RUNNING" },
      data: { status: "ERROR", errorMessage: "Cambió la fuente ERP configurada.", finishedAt: new Date() },
    });
    return true;
  }
  const mode = parseFacturadorSyncMode(job.syncMode);
  if (job.trigger === "AUTOMATIC") {
    state.lastTick = Math.floor(Date.now() / 60_000);
    await runSync(mode, config, state, job.id);
  } else {
    try {
      const client = mode === "FULL"
        ? new FacturadorClient({ ...getFacturadorConfig(), startProductPage: 1, maxProductPages: null })
        : new FacturadorClient();
      await syncFacturadorProducts({ client, syncMode: mode, trigger: job.trigger, worker: { resumeId: job.id } });
    } catch (error) {
      if (!(error instanceof ErpSyncCancelledError)) console.error("[ERP scheduler] Falló la solicitud manual.", error);
    }
  }
  return true;
}

async function main() {
  const config = getSchedulerConfig();
  const state = await loadSchedulerState();

  if (!config.enabled && !workerHome) {
    console.log("[ERP scheduler] Deshabilitado por ERP_SYNC_SCHEDULER_ENABLED=0");
    await prisma.$disconnect();
    return;
  }

  const stopping = new AbortController();
  const stop = () => stopping.abort();

  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  while (!stopping.signal.aborted) {
    // The web deploy only moves the symlink. Switch code between tasks,
    // never while a download, product write or image batch is in progress.
    if (workerHome && await realpath(join(workerHome, "current")) !== process.cwd()) {
      console.log("[ERP scheduler] Trabajo terminado. Activando la nueva versión.");
      break;
    }
    if (workerHome && await runPending(config, state)) continue;
    const now = new Date();
    const minute = Math.floor(now.getTime() / 60000);
    if (!config.enabled || state.lastTick === minute) {
      const delay = Math.min(workerHome ? 4000 : 60000, getTickDelayMs(now));
      await sleep(delay, undefined, { signal: stopping.signal }).catch(error => {
        if (!stopping.signal.aborted) throw error;
      });
      continue;
    }
    state.lastTick = minute;
    const cooldownActive = state.cooldownUntil && Date.now() < state.cooldownUntil;
    const mode = cooldownActive ? null : resolveDueMode(config, now);

    if (cooldownActive) {
      const remainingMinutes = Math.max(1, Math.ceil((state.cooldownUntil! - Date.now()) / 60_000));
      console.log(
        `[ERP scheduler] Enfriamiento activo. Próximo intento en ~${remainingMinutes} minuto(s).`,
      );
    }

    if (mode) {
      await runSync(mode, config, state);
    } else {
      console.log("[ERP scheduler] Sin modo due para este minuto; esperando siguiente tick.");
    }

    // Procesar cola de eventos pendientes como red de seguridad redundante
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { processSyncQueue } = require("../src/lib/facturador/sync-processor");
      const queueResult = await processSyncQueue();
      if (queueResult.processed > 0) {
        console.log(
          `[ERP scheduler] Cola de eventos procesada: Total=${queueResult.processed} Completados=${queueResult.completed} Fallidos=${queueResult.failed}`,
        );
      }
    } catch (queueErr) {
      console.error("[ERP scheduler] Error al procesar cola de eventos pendientes:", queueErr);
    }

    await runImageRefresh(config, state);
    if (workerHome && !state.cooldownUntil && process.env.ERP_SHEETS_ENABLED !== "0") {
      try {
        const { syncPublishedSheets } = await import("../src/lib/facturador/editorial-queue");
        await syncPublishedSheets(workerHome);
      } catch (error) {
        console.error("[ERP fichas] No se pudo procesar la cola", error instanceof Error ? error.name : "Error");
      }
    }
    state.cooldownUntil = state.cooldownUntil && Date.now() < state.cooldownUntil ? state.cooldownUntil : null;
    await saveSchedulerState(state);
  }
  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error("[ERP scheduler] Error fatal:", error);
  await prisma.$disconnect();
  process.exit(1);
});
