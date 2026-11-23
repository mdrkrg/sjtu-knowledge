import { mkdirSync } from "node:fs";
import { startFakeCanvas } from "./fakes/canvas";
import { startFakeWeknora } from "./fakes/weknora";
import {
  E2E_CANVAS_CLIENT_ID,
  E2E_CANVAS_CLIENT_SECRET,
  fakeCanvasLtiOptions,
} from "./harness/apps";
import { resolveConfig } from "./harness/config";
import {
  migrateProvisioningDatabase,
  prepareSourceWorkspace,
  resetE2eDatabase,
  upTestDatabase,
} from "./harness/db";

/**
 * Prepare the provisioning test database and fake upstreams. Specs start
 * their own Portal and daemon processes as needed.
 */
export default async function globalSetup(): Promise<void> {
  const config = resolveConfig();
  mkdirSync(config.logDir, { recursive: true });

  await prepareSourceWorkspace(config);
  await upTestDatabase(config);
  await resetE2eDatabase(config);
  await migrateProvisioningDatabase(config);

  await startFakeWeknora({
    port: config.weknoraPort,
    ltiSharedSecret: config.ltiSharedSecret,
    platformApiKey: config.weknoraPlatformApiKey,
  });
  await startFakeCanvas({
    port: config.canvasPort,
    clientId: E2E_CANVAS_CLIENT_ID,
    clientSecret: E2E_CANVAS_CLIENT_SECRET,
    lti: fakeCanvasLtiOptions(config),
  });
}
