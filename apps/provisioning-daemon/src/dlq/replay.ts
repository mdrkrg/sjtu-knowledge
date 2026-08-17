import type { DaemonDeps } from "../deps.ts";

export interface DlqBackoff {
  baseBackoffMs: number;
  maxRetries: number;
}

/**
 * Replay every due dlq entry. Provisioning step entries re-run the course
 * pipeline, membership entries are retried through the shared roster
 * helpers, and failures get exponential backoff until the retry cap.
 */
export async function runDlqReplay(deps: DaemonDeps, backoff: DlqBackoff): Promise<void> {
  void deps;
  void backoff;
  throw new Error("not implemented");
}
