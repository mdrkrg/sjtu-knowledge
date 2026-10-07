/** Browser-safe control protocol; not a daemon API. */
export const PORTAL_COMMANDS = [
  "poll-once",
  "provision-pending",
  "roster-sweep",
  "dlq-replay",
] as const;

export type PortalCommand = (typeof PORTAL_COMMANDS)[number];
export type PortalMode = "interactive" | "gallery";
export type PortalAction =
  | { type: "command"; command: PortalCommand }
  | { type: "reset"; mode: PortalMode }
  | { type: "login"; role: "teacher" | "admin" }
  | { type: "fail-next-provision" }
  | { type: "drop-student"; courseId: number };
export type PortalActionRequest =
  | Exclude<PortalAction, { type: "reset" }>
  | (Extract<PortalAction, { type: "reset" }> & { confirm: true });
export type PortalActionResult = { url: string };

// biome-ignore lint/suspicious/noConfusingVoidType: void models async handlers with no return.
export type PortalActionExecutionResult = PortalActionResult | void;

export interface PortalJob {
  id: string;
  action: PortalAction;
  status: "running" | "succeeded" | "failed";
  output: string;
  result?: PortalActionResult;
}

export interface PortalWorldState {
  mode: PortalMode;
  courses: Array<{ id: number; name: string }>;
  ready?: boolean;
  reason?: string;
}

export interface PortalSnapshot extends PortalWorldState {
  ready: boolean;
  job: PortalJob | null;
}
