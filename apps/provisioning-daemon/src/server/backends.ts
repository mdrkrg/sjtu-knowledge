import { AesGcmVault, createPostgresRepositories } from "@sjtu-knowledge/provisioning-core";
import type { DaemonConfig } from "../config.ts";
import type { DaemonDeps } from "../deps.ts";
import { HttpCanvasClient } from "./canvas-http.ts";
import {
  InMemoryContentSyncLogRepository,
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
  const clients = {
    vault: new AesGcmVault(config.vaultEncryptionKey),
    weknora: new HttpWeKnoraGateway({
      baseUrl: config.weknoraBaseUrl,
      settings: {
        platformApiKey: config.weknoraPlatformApiKey,
        embeddingModelId: config.weknoraKbEmbeddingModelId,
        summaryModelId: config.weknoraKbSummaryModelId,
      },
    }),
    canvas: new HttpCanvasClient(
      config.canvasBaseUrl,
      config.canvasClientId,
      config.canvasClientSecret,
    ),
  };
  if (config.storage === "postgres") {
    const { repositories, close } = createPostgresRepositories(
      config.databaseUrl,
      logQuery === undefined ? undefined : { logger: { logQuery } },
    );
    return { deps: { ...repositories, ...clients }, close };
  }
  const grants = new InMemoryGrantsRepository();
  const courseTeachers = new InMemoryCourseTeachersRepository();
  return {
    deps: {
      grants,
      courseTeachers,
      tokens: new InMemoryTokensRepository({ grants, courseTeachers }),
      enrollments: new InMemoryEnrollmentsRepository(),
      contentSyncLog: new InMemoryContentSyncLogRepository(),
      rosterLog: new InMemoryRosterSyncLogRepository(),
      dlq: new InMemoryDlqRepository(),
      ...clients,
    },
    close: async () => {},
  };
}
