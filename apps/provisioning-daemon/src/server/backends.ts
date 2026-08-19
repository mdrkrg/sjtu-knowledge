import { createPostgresRepositories } from "@sjtu-knowledge/provisioning-core";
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

export interface BuiltDeps {
  deps: DaemonDeps;
  /** Release the storage connection pool; no-op for the memory backend. */
  close: () => Promise<void>;
}

/**
 * Wire the daemon dependencies from configuration. STORAGE=postgres uses the
 * shared provisioning-core repositories; STORAGE=memory runs the dev backend
 * with in-memory repositories, the real vault, and the real Canvas and
 * WeKnora clients. An optional query logger receives every postgres query.
 */
export function buildDeps(
  config: DaemonConfig,
  logQuery?: (query: string, params: unknown[]) => void,
): BuiltDeps {
  if (config.storage === "postgres") {
    const { repositories, close } = createPostgresRepositories(
      config.databaseUrl,
      logQuery === undefined ? undefined : { logger: { logQuery } },
    );
    return {
      deps: {
        grants: repositories.grants,
        courseTeachers: repositories.courseTeachers,
        tokens: repositories.tokens,
        enrollments: repositories.enrollments,
        rosterLog: repositories.rosterLog,
        dlq: repositories.dlq,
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
      },
      close,
    };
  }
  return {
    deps: {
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
    },
    close: async () => {},
  };
}
