import type { CanvasClient } from "./canvas.ts";
import type {
  CourseTeachersRepository,
  DlqRepository,
  EnrollmentsRepository,
  GrantsRepository,
  RosterSyncLogRepository,
  TokensRepository,
} from "./repositories.ts";
import type { WeKnoraGateway } from "./weknora.ts";

/** Everything the daemon needs beyond configuration. */
export interface DaemonDeps {
  grants: GrantsRepository;
  courseTeachers: CourseTeachersRepository;
  tokens: TokensRepository;
  enrollments: EnrollmentsRepository;
  rosterLog: RosterSyncLogRepository;
  dlq: DlqRepository;
  weknora: WeKnoraGateway;
  canvas: CanvasClient;
}
