/** Render any thrown value as a loggable, persistable message. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
