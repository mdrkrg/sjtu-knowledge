import { definePlugin } from "nitro";
import { startWebRuntime } from "./runtime";

function writeLog(level: string, event: string, fields: Record<string, unknown> = {}): void {
  const record = {
    timestamp: new Date().toISOString(),
    level,
    event,
    service: process.env.SERVICE_NAME ?? "know-log-web",
    environment: process.env.NODE_ENV ?? "production",
    version: process.env.SERVICE_VERSION ?? "development",
    ...fields,
  };
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

export default definePlugin((nitroApp) => {
  if (import.meta.env.DEV) return;

  let runtime: ReturnType<typeof startWebRuntime>;
  try {
    runtime = startWebRuntime({ log: writeLog });
  } catch (error) {
    writeLog("fatal", "service.startup_failed", {
      failure_stage: "runtime",
      error: {
        type: error instanceof Error ? error.name : "Error",
        code: "runtime_initialization_failed",
      },
    });
    throw error;
  }

  writeLog("info", "service.started", {
    port: Number(process.env.NITRO_PORT ?? process.env.PORT ?? 3000),
  });

  nitroApp.hooks.hook("close", async () => {
    await runtime.stop();
  });
});
