import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { desktopMediaPreflight } from "@mellodifai/shared/media-tools";
import { createClient } from "@supabase/supabase-js";
import { resolveWorkerId } from "../../../ops/lib/worker-id.js";
import {
  type EngineAvailability,
  publishEngines,
} from "./comfy/availability.js";
import { COMFY_CONFIG, comfyInputDir, comfyOutputDir } from "./comfy/config.js";
import type { LocalRuntime } from "./comfy/runtime.js";
import {
  type ComfySupervisor,
  createComfySupervisor,
  nvidiaFreeVramMb,
} from "./comfy/supervisor.js";
import { SupabaseDb } from "./db.js";
import { Engine } from "./engine.js";
import { fakeStages } from "./fake/index.js";
import { fakeSongless } from "./fake/lyrics-assist.js";
import { WorkerLoop } from "./loop.js";
import { serviceLedger, validateEngineEntries } from "./providers/ledger.js";
import { providerKeyAvailability } from "./providers/paid.js";
import {
  type DispatchDb,
  dispatchTick,
  startPublishDispatcher,
  supabaseDispatchDb,
} from "./publishing/dispatcher.js";
import { publishingOn, withPublishingGate } from "./publishing/gate.js";
import {
  FakeYouTubeClient,
  type YouTubeClient,
  YouTubeProvider,
  ytScriptClient,
} from "./publishing/youtube.js";
import { workerRuntimeRoot, workerTempDir } from "./runtime.js";
import { startScheduler } from "./scheduler.js";
import { loadSecrets, type Secrets } from "./secrets.js";
import { refreshBalance } from "./stages/generate-song.js";
import { songlessStages, stages } from "./stages/index.js";
import { ENGINE_ROOT } from "./stages/utils.js";
import { SupabaseStorage } from "./storage.js";
import { measureMissingTakes } from "./take-durations.js";
import {
  editWorkspaceProtection,
  recoverEditAttempts,
  sweepEditWorkspaces,
} from "./video-edit/sweep.js";
import { WorkspaceFactory } from "./workspace.js";

// Runs refresh now and every ten minutes, never two at once; the returned function stops it.
export function startPeriodicRefresh(refresh: () => Promise<void>) {
  let pending: Promise<void> | undefined;
  const tick = () => {
    if (!pending)
      pending = refresh()
        .catch(() => {})
        .finally(() => {
          pending = undefined;
        });
  };
  tick();
  const timer = setInterval(tick, 600_000);
  return async () => {
    clearInterval(timer);
    await pending;
  };
}
export function startBalanceRefresh(
  refresh: () => Promise<void>,
  hasKieKey: boolean,
) {
  return hasKieKey ? startPeriodicRefresh(refresh) : async () => {};
}

// The ComfyUI server belongs to the worker process: a local generate_song starts it and stops it
// at the end of the stage, and a server left by a crashed worker is adopted on start, so its
// running prompt can be followed again by the requeued job.
export async function startLocalEngines(options: {
  supervisor: Pick<ComfySupervisor, "adopt" | "stop">;
  publish: () => Promise<void>;
  report: (line: string) => void;
}) {
  try {
    if (await options.supervisor.adopt())
      options.report("Adopted the ComfyUI server already running on this PC");
  } catch (error) {
    options.report(`ComfyUI adoption failed: ${String(error)}`);
  }
  const stopPublish = startPeriodicRefresh(() =>
    options.publish().catch((error: unknown) => {
      options.report(`Engine availability refresh failed: ${String(error)}`);
    }),
  );
  return async () => {
    await stopPublish();
    // Never leave the GPU held by a server nobody will stop.
    await options.supervisor.stop().catch(() => {});
  };
}

// MELLODIFAI_LOCAL_ENGINES=off (the desktop app): this worker has no ComfyUI. It never looks
// at the shared port, adopts or stops a server, and lists no local engine, so a local
// generate_song fails at once with the "not available" message.
export function localEnginesOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.MELLODIFAI_LOCAL_ENGINES !== "off";
}

export async function localEngines(options: {
  on: boolean;
  fake: boolean;
  makeSupervisor: () => ComfySupervisor;
  publish: (
    check?: () => Promise<Record<string, EngineAvailability>>,
  ) => Promise<void>;
  report: (line: string) => void;
}): Promise<{ comfy?: LocalRuntime; stop: () => Promise<void> }> {
  if (!options.on) {
    options.report(
      "local engines off (MELLODIFAI_LOCAL_ENGINES=off): ComfyUI is never used",
    );
    await options
      .publish(async () => ({}))
      .catch((error: unknown) => {
        options.report(`Engine availability refresh failed: ${String(error)}`);
      });
    return { stop: async () => {} };
  }
  const supervisor = options.makeSupervisor();
  const comfy: LocalRuntime = {
    supervisor,
    outputDir: comfyOutputDir(COMFY_CONFIG),
    inputDir: comfyInputDir(COMFY_CONFIG),
    freeVramMb: nvidiaFreeVramMb,
  };
  const stop = options.fake
    ? async () => {}
    : await startLocalEngines({
        supervisor,
        publish: () => options.publish(),
        report: options.report,
      });
  return { comfy, stop };
}

export function installSignals(
  loop: Pick<WorkerLoop, "stop" | "forceStop">,
  source: {
    on(signal: string, listener: () => void): unknown;
    off(signal: string, listener: () => void): unknown;
  } = process,
  exit: (code: number) => void = (code) => process.exit(code),
  report: (message: string) => void = console.error,
) {
  let signals = 0;
  const handle = () => {
    signals += 1;
    const stopping = signals === 1 ? loop.stop() : loop.forceStop();
    void stopping
      .then(() => exit(0))
      .catch(() => {
        report("Worker shutdown failed after requeue attempt");
        exit(0);
      });
  };
  source.on("SIGINT", handle);
  source.on("SIGTERM", handle);
  return () => {
    source.off("SIGINT", handle);
    source.off("SIGTERM", handle);
  };
}

// "Pubblica": the app's clock flips private YouTube uploads public at their slot, only while the
// worker loop is healthy (its health check is the dispatcher's gate). Returns the stop function.
export function startPublishing(options: {
  db: DispatchDb;
  youtube: YouTubeClient;
  workerId: string;
  loop: Pick<WorkerLoop, "healthy">;
  report: (line: string) => void;
  intervalMs?: number;
  // false (WORKER_PUBLISHING=off): the clock never runs and nothing reaches YouTube.
  enabled?: boolean;
}) {
  if (options.enabled === false) {
    options.report(
      "publishing off (WORKER_PUBLISHING=off): the publishing clock is not started",
    );
    return () => {};
  }
  const providers = new Map([
    ["native:youtube", new YouTubeProvider(options.youtube)],
  ]);
  return startPublishDispatcher(
    () =>
      dispatchTick({
        db: options.db,
        providers,
        workerId: options.workerId,
        healthy: () => options.loop.healthy(),
        report: options.report,
      }),
    { intervalMs: options.intervalMs ?? 30_000, report: options.report },
  );
}

let startupSecrets: Secrets | undefined;
export async function reportStartupFailure(error: unknown, secrets?: Secrets) {
  const safe =
    secrets ?? (await loadSecrets({ ...process.env, WORKER_ENV_FILES: "" }));
  console.error(
    safe.redact(
      `Worker startup failed: ${error instanceof Error ? error.message : String(error)}`,
    ),
  );
}

export async function main() {
  const missing = desktopMediaPreflight();
  if (missing.length) console.warn("missing_media_tool:" + missing.join(", "));
  const secrets = await loadSecrets();
  startupSecrets = secrets;
  const report = (line: string) => console.error(secrets.redact(line));
  await mkdir(workerTempDir(), { recursive: true });
  const url = secrets.values.SUPABASE_URL;
  const key = secrets.values.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  const workerId = resolveWorkerId(secrets.values.WORKER_ID);
  const db = new SupabaseDb(url, key, secrets.values.WORKER_OWNER_ID);
  const client = createClient(url, key);
  await recoverEditAttempts(client)
    .then((recovered) =>
      sweepEditWorkspaces(
        join(workerRuntimeRoot(), "projects"),
        editWorkspaceProtection(client),
        recovered,
      ),
    )
    .catch(() => report("Edit workspace cleanup could not finish."));
  const engine = new Engine({
    validateEntries: (entries, providers) =>
      validateEngineEntries(client, entries, providers),
    log: async (line) => console.log(secrets.redact(line)),
    secrets,
    report,
  });
  const providerKeys = providerKeyAvailability(
    secrets.values,
    process.env.WORKER_FAKE === "1",
  );
  const balanceAbort = new AbortController();
  const stopBalance =
    process.env.WORKER_FAKE === "1"
      ? async () => {}
      : startBalanceRefresh(
          () =>
            refreshBalance({
              engine: engine.withWorkspace(
                workerRuntimeRoot(),
                async (line) => report(line),
                balanceAbort.signal,
              ),
              ws: { root: workerRuntimeRoot() },
              db,
              secrets,
              signal: balanceAbort.signal,
              log: async (line) => report(line),
            }),
          providerKeys.kie,
        );
  const customEngine = process.env.MDF_CUSTOM_ENGINE === "1";
  const { comfy, stop: stopLocal } = await localEngines({
    on: localEnginesOn(),
    fake: process.env.WORKER_FAKE === "1",
    makeSupervisor: () => createComfySupervisor({ secrets, report }),
    publish: (check) =>
      publishEngines(db, workerId, check, providerKeys, customEngine),
    report,
  });
  const publishing = publishingOn();
  const workspace = new WorkspaceFactory();
  const storage = new SupabaseStorage(client);
  const owner = secrets.values.WORKER_OWNER_ID;
  const stopMeasurements = startPeriodicRefresh(() =>
    measureMissingTakes({
      client,
      db,
      engine,
      workspace,
      storage,
      signal: balanceAbort.signal,
      ...(owner ? { owner } : {}),
      report,
    }),
  );
  const loop = new WorkerLoop({
    db,
    workerId,
    stages: withPublishingGate(stages, publishing),
    fakeStages: withPublishingGate(fakeStages, publishing),
    songless: songlessStages,
    fakeSongless,
    workspace,
    engine,
    storage,
    secrets,
    groqLedger: () => serviceLedger(client, null, "groq", ""),
    kieLedger: () => serviceLedger(client, null, "kie", ""),
    report,
    ...(comfy ? { comfy } : {}),
  });
  const stopScheduler = startScheduler(client, workerId);
  // The e2e stack (WORKER_FAKE=1) uses the fake YouTube client: no network, no real upload.
  const youtube =
    process.env.WORKER_FAKE === "1"
      ? new FakeYouTubeClient()
      : ytScriptClient(async (args) => {
          let output = "";
          await engine
            .withWorkspace(
              workerRuntimeRoot(),
              async (line) => {
                output += `${line}\n`;
              },
              balanceAbort.signal,
            )
            .run("python", ["-I", "-X", "utf8", "publish/yt.py", ...args], {
              cwd: ENGINE_ROOT,
            });
          return output;
        });
  const stopPublishing = startPublishing({
    db: supabaseDispatchDb(client),
    youtube,
    workerId,
    loop,
    report,
    intervalMs: Number(process.env.PUBLISH_DISPATCH_INTERVAL_MS) || 30_000,
    enabled: publishing,
  });
  const removeSignals = installSignals(
    {
      stop: async () => {
        stopScheduler();
        stopPublishing();
        balanceAbort.abort();
        await Promise.all([loop.stop(), stopBalance(), stopMeasurements()]);
        await stopLocal();
      },
      forceStop: async () => {
        stopScheduler();
        stopPublishing();
        balanceAbort.abort();
        await Promise.all([
          loop.forceStop(),
          stopBalance(),
          stopMeasurements(),
        ]);
        await stopLocal();
      },
    },
    process,
    (code) => process.exit(code),
    report,
  );
  try {
    await loop.runForever();
  } finally {
    stopScheduler();
    stopPublishing();
    balanceAbort.abort();
    await Promise.all([stopBalance(), stopMeasurements()]);
    await stopLocal();
    removeSignals();
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void main().catch(async (error: unknown) => {
    await reportStartupFailure(error, startupSecrets);
    process.exitCode = 1;
  });
}
