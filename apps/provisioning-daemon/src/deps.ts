import type {
  ContentSyncLogRepository,
  CourseTeachersRepository,
  DlqRepository,
  EnrollmentsRepository,
  GrantsRepository,
  RosterSyncLogRepository,
  TokensRepository,
} from "@sjtu-knowledge/provisioning-core";
import type { CanvasClient } from "./canvas.ts";
import type { Vault } from "./vault.ts";
import type { WeKnoraGateway } from "./weknora.ts";

/** Everything the daemon needs beyond configuration. */
export interface DaemonDeps {
  grants: GrantsRepository;
  courseTeachers: CourseTeachersRepository;
  tokens: TokensRepository;
  enrollments: EnrollmentsRepository;
  rosterLog: RosterSyncLogRepository;
  contentSyncLog: ContentSyncLogRepository;
  dlq: DlqRepository;
  vault: Vault;
  weknora: WeKnoraGateway;
  canvas: CanvasClient;
}
