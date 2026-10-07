/** Browser-safe types/constants for the existing local control service, not a daemon API. */
export const PORTAL_COMMANDS = [
  "poll-once",
  "provision-pending",
  "roster-sweep",
  "dlq-replay",
  "retention-cleanup",
] as const;
export type PortalCommand = (typeof PORTAL_COMMANDS)[number];
export type PortalMode = "interactive" | "gallery";
export type PortalAction =
  | { type: "command"; command: PortalCommand; dryRun: boolean }
  | { type: "reset"; mode: PortalMode }
  | { type: "login"; role: "teacher" | "admin" }
  | { type: "fail-next-provision" }
  | { type: "drop-student"; courseId: number };
export type PortalActionRequest =
  | Exclude<PortalAction, { type: "reset" | "command" }>
  | (Extract<PortalAction, { type: "command" }> & { confirm?: boolean })
  | (Extract<PortalAction, { type: "reset" }> & { confirm: true });

export interface PortalJob {
  id: string;
  action: PortalAction;
  status: "running" | "succeeded" | "failed";
  output: string;
  result?: unknown;
}

export interface PortalWorldState {
  mode: PortalMode;
  courses: Array<{ id: number; name: string }>;
  ready?: boolean;
  reason?: string;
  requests?: Array<{ name: string; entries: Array<{ method: string; path: string }> }>;
}

export interface PortalSnapshot extends PortalWorldState {
  ready: boolean;
  job: PortalJob | null;
}
