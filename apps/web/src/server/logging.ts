import { AsyncLocalStorage } from "node:async_hooks";

export type LogLevel = "debug" | "info" | "warn" | "error" | "fatal";

export interface LogContext {
  request_id?: string;
  operation_id?: string;
  workspace_id?: string;
  actor_id?: string;
  session_id?: string;
  message_id?: string;
  knowledge_base_id?: string;
  document_id?: string;
  card_id?: string;
}

export type LogRecord = Readonly<Record<string, unknown>>;
type LogSink = (record: LogRecord) => void;

const MAX_RECORD_BYTES = 16 * 1024;
const MAX_STRING_LENGTH = 4_096;
const REDACTED = "[REDACTED]";
const levels: readonly LogLevel[] = ["debug", "info", "warn", "error", "fatal"];
const trustedEnvelopeFields: Record<string, true> = {
  timestamp: true,
  level: true,
  event: true,
  service: true,
  environment: true,
  version: true,
  request_id: true,
  operation_id: true,
  workspace_id: true,
  actor_id: true,
  session_id: true,
  message_id: true,
  knowledge_base_id: true,
  document_id: true,
  card_id: true,
};
const essentialFields: Record<string, true> = {
  ...trustedEnvelopeFields,
  status: true,
  duration_ms: true,
  failure_stage: true,
  error: true,
  upstream: true,
};
const contentFieldNames: Record<string, true> = {
  body: true,
  content: true,
  evidence: true,
  file_path: true,
  filepath: true,
  history: true,
  input: true,
  message: true,
  output: true,
  prompt: true,
  query: true,
  request_body: true,
  response_body: true,
  rewrite_query: true,
  session_title: true,
  stack_input: true,
  stack_output: true,
  text: true,
  title: true,
};
const immutableEnvelopeFields: Record<string, true> = {
  timestamp: true,
  level: true,
  event: true,
  service: true,
  environment: true,
  version: true,
};
const secretFieldPattern = /(?:^|_)(?:authorization|cookie|password|secret|token|api_?key)(?:$|_)/i;
const contextStorage = new AsyncLocalStorage<Readonly<LogContext>>();

let testSink: LogSink | undefined;

const configuredLevel = (): LogLevel => {
  const defaultLevel = testSink
    ? "debug"
    : process.env.NODE_ENV === "test"
      ? "fatal"
      : process.env.NODE_ENV === "production"
        ? "info"
        : "debug";
  const value = process.env.LOG_LEVEL ?? defaultLevel;
  if (levels.includes(value as LogLevel)) return value as LogLevel;
  throw new Error(`Invalid LOG_LEVEL: ${value}`);
};

const enabled = (level: LogLevel): boolean =>
  levels.indexOf(level) >= levels.indexOf(configuredLevel());
const normalizedKey = (key: string): string => key.replace(/[-.]/g, "_").toLowerCase();
const shouldRedact = (key: string): boolean => {
  const normalized = normalizedKey(key);
  return contentFieldNames[normalized] === true || secretFieldPattern.test(normalized);
};
const sanitizeString = (value: string): string =>
  value.replace(/[\r\n\u2028\u2029]+/g, " ").slice(0, MAX_STRING_LENGTH);

function sanitizeValue(value: unknown, seen: WeakSet<object>, key = "", depth = 0): unknown {
  if (shouldRedact(key)) return REDACTED;
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return sanitizeString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "symbol" || typeof value === "function") return undefined;
  if (depth >= 8) return "[MaxDepth]";
  if (value instanceof Error)
    return {
      type: sanitizeString(value.name || "Error"),
      message: sanitizeString(value.message),
      ...(value.stack ? { stack: sanitizeString(value.stack) } : {}),
    };
  if (typeof value !== "object") return sanitizeString(String(value));
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (Array.isArray(value)) {
    const result = value.slice(0, 100).map((item) => sanitizeValue(item, seen, key, depth + 1));
    seen.delete(value);
    return result;
  }
  const result: Record<string, unknown> = {};
  for (const [childKey, childValue] of Object.entries(value)) {
    const sanitized = sanitizeValue(childValue, seen, childKey, depth + 1);
    if (sanitized !== undefined) result[childKey] = sanitized;
  }
  seen.delete(value);
  return result;
}

const shrinkRecord = (record: Record<string, unknown>): Record<string, unknown> => {
  if (Buffer.byteLength(JSON.stringify(record)) <= MAX_RECORD_BYTES) return record;
  for (const key of Object.keys(record)) if (!essentialFields[key]) delete record[key];
  record.truncated = true;
  if (Buffer.byteLength(JSON.stringify(record)) <= MAX_RECORD_BYTES) return record;
  if (record.error && typeof record.error === "object") {
    const error = record.error as Record<string, unknown>;
    delete error.stack;
    if (typeof error.message === "string") error.message = error.message.slice(0, 512);
  }
  return record;
};

const stdoutSink: LogSink = (record) => {
  process.stdout.write(`${JSON.stringify(record)}\n`);
};

const writeRecord = (record: LogRecord): void => {
  try {
    (testSink ?? stdoutSink)(record);
  } catch {
    try {
      process.stderr.write(
        `${JSON.stringify({ timestamp: new Date().toISOString(), level: "error", event: "logging.write_failed", service: "know-log-web" })}\n`,
      );
    } catch {
      // Logging must never change the business result.
    }
  }
};

const emit = (
  level: LogLevel,
  event: string,
  fields: Readonly<Record<string, unknown>> = {},
): void => {
  if (!enabled(level)) return;
  const context = contextStorage.getStore() ?? {};
  const sanitizedFields = sanitizeValue(fields, new WeakSet()) as Record<string, unknown>;
  for (const field of Object.keys(immutableEnvelopeFields)) delete sanitizedFields[field];
  const record = shrinkRecord({
    timestamp: new Date().toISOString(),
    level,
    event: sanitizeString(event),
    service: process.env.SERVICE_NAME ?? "know-log-web",
    environment: process.env.NODE_ENV ?? "development",
    version: process.env.SERVICE_VERSION ?? "development",
    ...sanitizedFields,
    ...context,
  });
  writeRecord(record);
};

export const logger = {
  debug: (event: string, fields?: Readonly<Record<string, unknown>>): void =>
    emit("debug", event, fields),
  info: (event: string, fields?: Readonly<Record<string, unknown>>): void =>
    emit("info", event, fields),
  warn: (event: string, fields?: Readonly<Record<string, unknown>>): void =>
    emit("warn", event, fields),
  error: (event: string, fields?: Readonly<Record<string, unknown>>): void =>
    emit("error", event, fields),
  fatal: (event: string, fields?: Readonly<Record<string, unknown>>): void =>
    emit("fatal", event, fields),
};

export function runWithLogContext<T>(context: Readonly<LogContext>, callback: () => T): T {
  return contextStorage.run({ ...(contextStorage.getStore() ?? {}), ...context }, callback);
}

export function enterLogContext(context: Readonly<LogContext>): void {
  contextStorage.enterWith({ ...(contextStorage.getStore() ?? {}), ...context });
}

export function getLogContext(): Readonly<LogContext> {
  return contextStorage.getStore() ?? {};
}

export function createOperationId(): string {
  return crypto.randomUUID();
}

export function setLogSinkForTests(sink?: LogSink): void {
  testSink = sink;
}

export function errorFields(
  error: unknown,
  code: string,
  retryable = false,
): Record<string, unknown> {
  return {
    error: {
      type: error instanceof Error ? error.name : "UnknownError",
      code,
      message: error instanceof Error ? error.message : String(error),
      ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
      retryable,
    },
  };
}
