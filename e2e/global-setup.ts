import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { startFakeCanvas } from "./fakes/canvas";
import { startFakeWeknora } from "./fakes/weknora";
import {
  E2E_CANVAS_CLIENT_ID,
  E2E_CANVAS_CLIENT_SECRET,
  fakeCanvasLtiOptions,
  startWeb,
} from "./harness/apps";
import { resolveConfig, webUrl } from "./harness/config";
import {
  migrateProvisioningDatabase,
  migrateWebDatabase,
  prepareSourceWorkspace,
  resetE2eDatabases,
  upTestDatabases,
} from "./harness/db";

/**
 * Bring up the whole local e2e rig: throwaway Postgres instances (compose
 * test profile), fresh e2e databases + migrations, the two fakes, and the
 * real web dev server. Everything is torn down by global teardown: the web
 * process group via the state file, the fakes when this process exits.
 *
 * After boot, two canaries guard the rig: the root page must render 200, and
 * web must not have contacted either fake upstream before any test ran. Both
 * fail here, at startup, instead of as a confusing mid-suite assertion.
 */
export default async function globalSetup(): Promise<void> {
  const config = resolveConfig();
  mkdirSync(config.logDir, { recursive: true });

  await prepareSourceWorkspace(config);
  await upTestDatabases(config);
  await resetE2eDatabases(config);
  await migrateWebDatabase(config);
  await migrateProvisioningDatabase(config);

  const weknora = await startFakeWeknora({
    port: config.weknoraPort,
    ltiSharedSecret: config.ltiSharedSecret,
    platformApiKey: config.weknoraPlatformApiKey,
  });
  const canvas = await startFakeCanvas({
    port: config.canvasPort,
    clientId: E2E_CANVAS_CLIENT_ID,
    clientSecret: E2E_CANVAS_CLIENT_SECRET,
    lti: fakeCanvasLtiOptions(config),
  });

  const web = await startWeb(config);

  // The state file lands before the canaries so teardown can stop web even
  // when a canary throws. startProcess already recorded the web pid; merge
  // instead of overwriting so teardown can kill every run process.
  const statePath = path.join(config.repoRoot, "e2e", "test-results", "harness-state.json");
  const existing = existsSync(statePath)
    ? (JSON.parse(readFileSync(statePath, "utf8")) as Record<string, unknown>)
    : {};
  writeFileSync(
    statePath,
    JSON.stringify(
      {
        ...existing,
        webPid: web.pid,
        weknoraPort: weknora.port,
        canvasPort: canvas.port,
      },
      null,
      2,
    ),
  );

  const root = await fetch(webUrl(config, "/"));
  if (root.status !== 200) {
    throw new Error(`web root answered ${root.status} at boot; expected 200`);
  }
  const stray = [...weknora.requests(), ...canvas.requests()];
  if (stray.length > 0) {
    const seen = stray.map((entry) => `${entry.method} ${entry.path}`).join(", ");
    throw new Error(`web contacted fake upstreams during boot (${seen}); expected none`);
  }
}
