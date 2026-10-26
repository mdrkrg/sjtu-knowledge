import { definePlugin } from "nitro";
import type { AuthMaintenanceLogger } from "./auth/maintenance.mjs";
import { logger } from "./logging";
import { startWebRuntime } from "./runtime";

const maintenanceLog: AuthMaintenanceLogger = (level, event, fields) => {
  logger[level](event, fields);
};

export default definePlugin((nitroApp) => {
  if (import.meta.env.DEV) return;

  let runtime: ReturnType<typeof startWebRuntime>;
  try {
    runtime = startWebRuntime({ log: maintenanceLog });
  } catch (error) {
    logger.fatal("service.startup_failed", {
      failure_stage: "runtime",
      error: {
        type: error instanceof Error ? error.name : "Error",
        code: "runtime_initialization_failed",
      },
    });
    throw error;
  }

  logger.info("service.initialized", {
    port: Number(process.env.NITRO_PORT ?? process.env.PORT ?? 3000),
  });

  nitroApp.hooks.hook("close", async () => {
    await runtime.stop();
  });
});
