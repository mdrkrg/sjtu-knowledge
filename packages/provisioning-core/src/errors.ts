/**
 * A human-readable description of an error. Connection failures arrive as an
 * AggregateError with an empty message whose causes carry the actual reasons,
 * so those are joined instead of printing nothing.
 */
export function describeError(error: unknown): string {
  if (error instanceof AggregateError && error.message === "" && error.errors.length > 0) {
    return error.errors.map((cause) => describeError(cause)).join("; ");
  }
  if (error instanceof Error) {
    if (error.message !== "") return error.message;
    if ("code" in error && typeof error.code === "string" && error.code !== "") {
      return error.code;
    }
    return error.name;
  }
  return String(error);
}
