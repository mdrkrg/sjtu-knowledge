import type { DaemonConfig } from "../config.ts";
import type { DaemonDeps } from "../deps.ts";
import { AesGcmVault } from "./aesgcm-vault.ts";
import { HttpCanvasClient } from "./canvas-http.ts";
import {
  InMemoryCourseTeachersRepository,
  InMemoryDlqRepository,
  InMemoryEnrollmentsRepository,
  InMemoryGrantsRepository,
  InMemoryRosterSyncLogRepository,
  InMemoryTokensRepository,
} from "./memory.ts";
import { HttpWeKnoraGateway } from "./weknora-http.ts";

/**
 * Wire the daemon dependencies from configuration. The postgres backend is
 * not implemented yet; STORAGE=memory runs the dev backend with in-memory
 * repositories, the real vault, and the real Canvas and WeKnora clients.
 */
export function buildDeps(config: DaemonConfig): DaemonDeps {
  if (config.storage === "postgres") {
    throw new Error("postgres storage is not wired yet; set STORAGE=memory to run the dev backend");
  }
  return {
    grants: new InMemoryGrantsRepository(),
    courseTeachers: new InMemoryCourseTeachersRepository(),
    tokens: new InMemoryTokensRepository(),
    enrollments: new InMemoryEnrollmentsRepository(),
    rosterLog: new InMemoryRosterSyncLogRepository(),
    dlq: new InMemoryDlqRepository(),
    vault: new AesGcmVault(config.vaultEncryptionKey),
    weknora: new HttpWeKnoraGateway({
      baseUrl: config.weknoraBaseUrl,
      platformApiKey: config.weknoraPlatformApiKey,
    }),
    canvas: new HttpCanvasClient(
      config.canvasBaseUrl,
      config.canvasClientId,
      config.canvasClientSecret,
      "",
    ),
  };
}
